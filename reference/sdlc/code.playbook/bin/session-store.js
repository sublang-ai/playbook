// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// PBCLI-23: durable headless Captain sessions use one exact settled/uncertain
// record union and one exclusive, crash-recoverable lease per logical session.
// PBCLI-53: a fresh lease may move its newest same-directory predecessor's
// complete retained-generation map under guarded source-first publication.

import { createHash, randomUUID } from 'node:crypto';
import { createAssetStore, parseAssetUri, validateAssetRef, validateAssetRefs } from '../session-assets.js';
import {
  SESSION_MANIFEST_VERSION, EMPTY_REPLAY_SHA256, sha256,
  earlierManifestAsHistory, validateSessionManifest, recoveryFromManifest, manifestFromRecovery,
  contextFromRecovery, validateSessionContext, validateSessionHints, jobIds,
  projectRecovery, isRecordedAbsolutePath,
} from './portable-codec.js';
import { constants } from 'node:fs';
import {
  access,
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { homedir, hostname as systemHostname } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { assertSupportedEffort } from '@sublang/cligent';
import { KNOWN_PLAYER_ADAPTERS } from '@sublang/cligent/tmux-play';
import {
  assertPlaybookRuntimeSnapshot,
  snapshotJsonValue,
  validatePlayerResult,
} from '../../../../src/xstate-runtime.js';
import { assertPlaybookCaptainShellSnapshot } from '../playbook-captain.js';
import {
  classifyOwnerMachine,
  describeOwnerMachine,
  isMachineIdentity,
  lazyMachineIdentity,
  resolveMachineIdentity,
} from './machine-identity.js';
import { sameFileIdentity, syncDirectory, tightenPrivateEntry, verifyPrivateEntry, needsTightening, mkdirPrivate, privatePermissions, renameWithRetry } from './private-paths.js';
import { createSessionFiles, EMPTY_LOG_BINDING, SESSION_STORAGE_VERSION } from './session-files.js';

export const CAPTAIN_SESSION_RECORD_KIND = 'captain-session';
export const RECORDS_STREAM_VERSION = 1;
const ARTIFACT_SCHEMA = 4;
export const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const CAPTAIN_SESSION_STRUCTURAL_PROJECTION_SCHEMA_VERSION = 1;
export const CAPTAIN_SESSION_EXECUTION_PROJECTION_SCHEMA_VERSION = 2;

const PLAYER_ID_PATTERN = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/;
const ROLE_ID_WHITESPACE_OR_CONTROL = /[\s\p{Cc}]/u;
const RESERVED_ID = 'captain';
// call-continuation-16: how a player exchange that delivered no output settled.
const PLAYER_EXCHANGE_SETTLEMENTS = Object.freeze(['not-yet', 'none-can-fit', 'empty', 'failed', 'aborted']);

// PBCLI-4: a local role id is its source role name lowercased by Unicode case
// mapping — nonempty, free of whitespace and control characters, and equal to
// its own lowercase form. The rule restricts neither script nor alphabet, so
// `coder`, `编码者`, and `作者` are canonical while `Coder` is not. Callers
// enforce the reserved `captain` name separately.
export function isCanonicalLocalRoleId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value === value.toLowerCase() &&
    !ROLE_ID_WHITESPACE_OR_CONTROL.test(value)
  );
}
const KNOWN_ADAPTERS = new Set(KNOWN_PLAYER_ADAPTERS);

const COMMON_RECORD_KEYS = [
  'schemaVersion',
  'kind',
  'state',
  'sessionId',
  'createdAt',
  'updatedAt',
  'cwd',
  'structuralProjection',
  'lastAppliedExecutionProjection',
  'snapshot',
];
const UNCERTAIN_KEYS = [
  'baseUpdatedAt',
  'input',
  'attemptId',
  'markedAt',
  'attemptedExecutionProjection',
];
const LEASE_SCHEMA_VERSION = 1;
const LEASE_KIND = 'captain-session-lease';
const LEASE_OWNER_FILE = 'owner.json';
const LEASE_OWNER_KEYS = [
  'schemaVersion',
  'kind',
  'sessionId',
  'ownerToken',
  'pid',
  'hostname',
  'acquiredAt',
];
const PLAYBOOK_SESSION_NOT_FOUND = 'PLAYBOOK_SESSION_NOT_FOUND';
const PLAYBOOK_SESSION_LEASE_ACTIVE = 'PLAYBOOK_SESSION_LEASE_ACTIVE';
const ACTIVE_LEASE_ERROR = Symbol('active Playbook session lease');
const DEFAULT_FS_OPERATIONS = Object.freeze({
  access,
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  unlink,
});
const EMPTY_REPLAY_PREFIX_DIGEST = createHash('sha256').digest('hex');
// A lease writer keeps at most this much of what it appended for its reads.
const MAX_KEPT_APPENDED_BYTES = 8 * 1024 * 1024;

class ReplaySnapshotChangedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReplaySnapshotChangedError';
  }
}

// A session that can be read and not continued: a history-only manifest, one an
// earlier Playbook saved among them, or an earlier physical format.
class CaptainSessionRecordNonresumableError extends Error {
  constructor(schemaVersion, message, orderingBoundary, reason) {
    super(message);
    this.name = 'CaptainSessionRecordNonresumableError';
    this.schemaVersion = schemaVersion;
    this.orderingBoundary = orderingBoundary;
    this.reason = reason;
  }
}

// DR-111: a session in an earlier format — schema 7 or 8 storage, or a
// schema 2-6 record — is known and reported unsupported; any other value is
// an unknown format, which listing treats as invalid.
class UnsupportedSessionStorageError extends Error {
  constructor(storageVersion) {
    const earlier = [2, 3, 4, 5, 6, 7, 8].includes(storageVersion);
    super(`session storage schema ${storageVersion} is unsupported${earlier ? `; ${[7, 8].includes(storageVersion)
      ? 'convert it with `playbook sessions upgrade`' : 'an earlier Playbook version can migrate it'}` : ''}`);
    this.name = 'UnsupportedSessionStorageError';
    this.storageVersion = storageVersion;
    this.earlier = earlier;
  }
}

class CaptainSessionNotFoundError extends Error {
  constructor(sessionId, path) {
    super(
      `Captain session ${JSON.stringify(sessionId)} at ${JSON.stringify(path)} does not exist`,
    );
    this.name = 'CaptainSessionNotFoundError';
    this.code = PLAYBOOK_SESSION_NOT_FOUND;
  }
}

class CaptainSessionLeaseActiveError extends Error {
  constructor(sessionId, pid) {
    super(
      `cannot acquire Captain session ${JSON.stringify(sessionId)} lease: Captain session lease is active in process ${pid}`,
    );
    this.name = 'CaptainSessionLeaseActiveError';
    this.code = PLAYBOOK_SESSION_LEASE_ACTIVE;
    this[ACTIVE_LEASE_ERROR] = true;
    this.sessionId = sessionId;
    this.pid = pid;
  }
}

function foreignCaptainSessionLeaseActiveError(sessionId, hostname) {
  const error = new Error(
    `Captain session ${JSON.stringify(sessionId)} lease is owned by ${describeOwnerMachine(hostname)}`,
  );
  error.code = PLAYBOOK_SESSION_LEASE_ACTIVE;
  error[ACTIVE_LEASE_ERROR] = true;
  return error;
}

function isActiveLeaseError(value) {
  return value?.[ACTIVE_LEASE_ERROR] === true;
}

export function defaultCaptainSessionsDir(
  env = process.env,
  home = env.HOME ?? homedir(),
) {
  return join(typeof env.SPEX_HOME === 'string' && env.SPEX_HOME.trim() !== '' ? env.SPEX_HOME : join(home, '.spex'), 'sessions');
}

// PBCLI-78: front-end bootstrap checks the same private filesystem boundary
// as later store operations without creating an otherwise-unused directory.
// A missing leaf is usable because the first lease publication creates it.
export async function assertCaptainSessionsDirectoryUsable(
  sessionsDir,
  options = {},
) {
  if (typeof sessionsDir !== 'string' || !isAbsolute(sessionsDir)) {
    throw new Error('Captain session store path must be absolute');
  }
  const fs = { ...DEFAULT_FS_OPERATIONS, ...(options.fsOps ?? {}) };
  try {
    await prepareSessionPermissions(sessionsDir, fs);
    await assertPrivateDirectory(sessionsDir, fs);
    await fs.access(
      sessionsDir,
      constants.R_OK | constants.W_OK | constants.X_OK,
    );
    return;
  } catch (cause) {
    if (cause?.code !== 'ENOENT') throw cause;
  }

  // Reject a symlink or non-directory anywhere in an otherwise missing path;
  // mode 0700 becomes mandatory once the sessions directory itself exists.
  let cursor = sessionsDir;
  for (;;) {
    try {
      await assertDirectoryNotLink(cursor, fs);
      await fs.access(cursor, constants.W_OK | constants.X_OK);
      return;
    } catch (cause) {
      if (cause?.code !== 'ENOENT') throw cause;
      const parent = dirname(cursor);
      if (parent === cursor) throw cause;
      cursor = parent;
    }
  }
}

// PBCLI-73: caller-shape rejection precedes the PBCLI-75 sanitizer so Task 3
// can keep non-latching argument errors distinct from latching data failures.
export function assertReplayAppendArguments(record, role) {
  if (
    typeof record !== 'object' ||
    record === null ||
    Array.isArray(record)
  ) {
    throw new TypeError('replay append record must be an object');
  }
  if (
    role !== undefined &&
    (typeof role !== 'string' || role.length === 0)
  ) {
    throw new TypeError('replay append role must be a nonempty string');
  }
  return record;
}

export function sanitizeReplayRecord(value) {
  const sanitized = sanitizeReplayValue(value, 'replay record', new Set());
  return requireRecord(sanitized, 'replay record');
}

// PBCLI-75/76/83: one lease-owned writer verifies the retained prefix, queues
// appends, and keeps replay durability fail-soft beside canonical settlement.
// Bounded physical replay preserves the public readable/durable distinction.
// A failed append latches history incompleteness; recovery writes remain open.
async function createLeaseReplayWriter({ sessionId, sessionsDir, fs, assertOwner, readStream, files, binding, checkpoint }) {
  let lastReadableSeq = null, lastDurableSeq = null, incomplete = true, closed = false;
  // DR-109: the verified prefix is what this writer verified at initialization
  // and appended since: a running SHA-256 of the exact envelope bytes, the
  // digest at the durable sequence, and the context records. It answers a
  // checkpoint without rereading the log; a latch discards it for the lease.
  let prefix = null;
  // DR-111: the log writer and the log prefix its durable sequence binds;
  // without a writer the manifest keeps binding its earlier prefix.
  let log = null, durableBinding;
  // DR-111: the envelopes this writer appended are exactly the log's suffix
  // after `appendedFrom`, so the lease-bound read of that suffix the host's
  // observer makes after each record opens no file: on Windows, opening a
  // segment just appended to costs a fresh antivirus scan of the whole file.
  // A latch or a request below the kept suffix reads the log instead.
  const appended = [], appendedSizes = [];
  let appendedFrom = null, appendedBytes = 0;
  let tail = Promise.resolve();
  const enqueue = (operation) => { const result = tail.then(operation); tail = result.catch(() => {}); return result; };
  const status = () => Object.freeze({ lastReadableSeq, lastDurableSeq, incomplete });
  const refresh = async () => {
    await assertPrivateDirectory(sessionsDir, fs);
    const read = await files.readLog(binding === undefined ? {} : { binding });
    const history = parseSessionHistory(read.lines);
    if (read.damage !== undefined || history.incomplete) throw new Error('session replay log is damaged');
    return { bytes: read.lines, history, read };
  };
  try {
    await assertOwner();
    const { bytes, history, read } = await refresh();
    // The manifest's bound prefix must verify before this writer extends
    // it; an unfinished final line beyond it is an unacknowledged append.
    if (read.bound !== undefined && !read.bound.ok) throw new Error(read.bound.reason);
    if (checkpoint !== undefined && (read.bound?.lines !== checkpoint.seq || history.digests[checkpoint.seq] !== checkpoint.sha256)) {
      throw new Error('session replay checkpoint differs from the bound log');
    }
    log = await files.createLogWriter({ read, sealedNames: new Set((binding?.sealed ?? []).map(({ name }) => name)) });
    durableBinding = log.binding();
    lastReadableSeq = lastDurableSeq = history.lastReadableSeq;
    appendedFrom = lastReadableSeq;
    const hash = createHash('sha256').update(bytes);
    prefix = {
      hash, durable: { seq: lastDurableSeq, sha256: hash.copy().digest('hex') },
      contexts: history.entries.filter(({ record }) => record.type === 'session_context'),
    };
    incomplete = false;
  } catch { /* Read failures cannot authorize new calls or overwrite evidence. */ }
  const latch = async () => {
    incomplete = true;
    prefix = null;
    try { lastReadableSeq = (await refresh()).history.lastReadableSeq; } catch { /* Keep the proven prefix. */ }
  };
  const extendPrefix = (line, record, seq) => {
    if (prefix === null) return;
    // Parsing exactly the written line keeps an indexed context identical to
    // the entry a complete read returns; any doubt falls back to that read.
    try {
      if (record.type === 'session_context') prefix.contexts.push(parseReplayEnvelope(line.subarray(0, -1), seq));
      prefix.hash.update(line);
    } catch { prefix = null; }
  };
  const keepAppended = (line, seq) => {
    try { appended.push(parseReplayEnvelope(line.subarray(0, -1), seq)); }
    catch { appended.length = appendedSizes.length = appendedBytes = 0; appendedFrom = seq; return; }
    appendedSizes.push(line.length);
    appendedBytes += line.length;
    while (appendedBytes > MAX_KEPT_APPENDED_BYTES && appended.length > 0) {
      appendedFrom = appended.shift().seq;
      appendedBytes -= appendedSizes.shift();
    }
  };
  const append = (record, role) => {
    if (closed) return Promise.reject(new Error('replay append admission is closed for release'));
    if (incomplete || lastReadableSeq === null) return Promise.resolve();
    try { assertReplayAppendArguments(record, role); } catch (cause) { return Promise.reject(cause); }
    return enqueue(async () => {
      if (lastReadableSeq === null || incomplete) return;
      // Sanitizer access can run caller code. Ownership refusal remains an
      // admission failure even if that code changed the canonical lease.
      let sanitized, sanitizationFailure, sanitizationFailed = false;
      try { sanitized = sanitizeReplayRecord(record); } catch (cause) { sanitizationFailed = true; sanitizationFailure = cause; }
      await assertOwner();
      try {
        if (sanitizationFailed) throw sanitizationFailure;
        if (lastReadableSeq >= Number.MAX_SAFE_INTEGER) throw new Error('replay stream sequence exhausted its safe integer range');
        const seq = lastReadableSeq + 1;
        const line = Buffer.from(`${JSON.stringify({v: RECORDS_STREAM_VERSION, seq, ...(role === undefined ? {} : {role}), record: sanitized})}\n`);
        await log.append(line, seq);
        lastReadableSeq = seq;
        extendPrefix(line, sanitized, seq);
        keepAppended(line, seq);
      } catch (cause) { await latch(); throw cause; }
    });
  };
  // The requested `afterSeq` when the kept suffix answers it, else undefined.
  const keptReadFrom = (options) => {
    if (incomplete || appendedFrom === null) return undefined;
    let afterSeq;
    try { afterSeq = validateReplayReadOptions(options); } catch { return undefined; }
    return afterSeq >= appendedFrom && afterSeq <= lastReadableSeq ? afterSeq : undefined;
  };
  const checkpointNow = async () => {
    if (incomplete || lastReadableSeq === null) return;
    try {
      // An append is synced, with any new segment's name, before it is
      // acknowledged, so a checkpoint only fixes the bound prefix.
      await assertOwner();
      await log.verify();
      durableBinding = log.binding();
      lastDurableSeq = lastReadableSeq;
      if (prefix !== null) prefix.durable = { seq: lastDurableSeq, sha256: prefix.hash.copy().digest('hex') };
    } catch { await latch(); }
  };
  return Object.freeze({
    append,
    read(options) {
      if (closed) return Promise.reject(new Error('replay writer is closing'));
      return enqueue(async () => {
        await assertOwner();
        if (lastReadableSeq === null) throw new Error('replay stream is unavailable for this lease');
        const afterSeq = keptReadFrom(options);
        if (afterSeq !== undefined) {
          // Each read returns its own entries, as a read of the log does.
          const entries = appended.filter(({ seq }) => seq > afterSeq).map((entry) => structuredClone(entry));
          return freezeReplayLeaseReadResult(entries, lastReadableSeq, lastDurableSeq, incomplete);
        }
        const result = await readStream(options);
        lastReadableSeq = result.lastReadableSeq;
        return freezeReplayLeaseReadResult(result.entries, lastReadableSeq, lastDurableSeq, incomplete);
      });
    },
    status,
    // The verified prefix's facts, or null where this writer holds none.
    verifiedPrefix: () => (incomplete || prefix === null ? null
      : Object.freeze({ durable: Object.freeze({ ...prefix.durable }), contexts: Object.freeze([...prefix.contexts]) })),
    // The log prefix the durable sequence binds, or undefined where no
    // trustworthy boundary was established.
    durableLog: () => (lastDurableSeq !== null && durableBinding !== undefined
      ? { seq: lastDurableSeq, binding: structuredClone(durableBinding) } : undefined),
    // DR-111: turn settlement seals the open segment; it never changes again.
    seal: () => enqueue(async () => { if (log !== null && !incomplete) { try { await log.seal(); } catch { await latch(); } } }),
    removeUnreferencedBlobs: (manifestParts) => enqueue(async () => {
      if (log === null) return;
      const referenced = log.referencedBlobs();
      for (const part of manifestParts) referenced.add(part.sha256);
      await files.removeUnreferencedBlobs(referenced);
    }),
    closeLog: () => enqueue(async () => { await log?.close(); }),
    checkpoint: () => enqueue(checkpointNow),
    closeAppendAdmission: () => { closed = true; },
    prepareRelease: () => enqueue(async () => { await checkpointNow(); await log?.close(); }),
  });
}

export function createCaptainSessionStore(options = {}) {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? env.HOME ?? homedir();
  const sessionsDir =
    options.sessionsDir ?? defaultCaptainSessionsDir(env, home);
  const now = options.now ?? (() => new Date());
  const createTempId = options.createTempId ?? randomUUID;
  const createLeaseToken = options.createLeaseToken ?? randomUUID;
  // DR-087: the owner's `hostname` carries this machine's identity, read
  // at the first lease boundary and kept once read, while a refusal is
  // read again at the next (playbook-cli-97); an explicit value stands in
  // for it (tests, migration sub-stores). An untagged owner is a legacy
  // host name, compared with the current one — or with an explicit
  // untagged value, which then names this machine both ways.
  const explicitHostname = options.hostname;
  const legacyHostname =
    options.legacyHostname ??
    (typeof explicitHostname === 'string' && !isMachineIdentity(explicitHostname)
      ? explicitHostname
      : systemHostname());
  const localIdentity = lazyMachineIdentity(() =>
    explicitHostname !== undefined
      ? explicitHostname
      : options.resolveHostname !== undefined
        ? options.resolveHostname()
        : resolveMachineIdentity({ env, homeDir: home }));
  const localPid = options.pid ?? process.pid;
  const probeProcess =
    options.probeProcess ?? ((pid) => process.kill(pid, 0));
  const fs = { ...DEFAULT_FS_OPERATIONS, ...(options.fsOps ?? {}) };
  // session-storage-11: a host that prepared the directory may forbid
  // creating it or an ancestor, so a directory that moves or vanishes
  // mid-operation is refused rather than recreated at its former path.
  const createSessionsDir =
    options.createSessionsDir === undefined ? true : options.createSessionsDir;
  const mayCreateDirectory = (directory) =>
    createSessionsDir || !isPathOrAncestor(directory, sessionsDir);
  const replayReadCursors = new Map();
  const replayReadQueues = new Map();
  const portableWriters = new Map();
  const fileStores = new Map();
  const filesFor = (sessionId) => {
    assertSessionId(sessionId);
    if (!fileStores.has(sessionId)) fileStores.set(sessionId, createSessionFiles({ sessionsDir, sessionId, fsOps: fs }));
    return fileStores.get(sessionId);
  };
  // DR-111: the store reads only schema 9; an earlier physical format is
  // reported unsupported and left unchanged for the conversion command. A
  // manifest of the earlier number is read as history (DR-128).
  const decodeStoredRoot = async (text, sessionId) => {
    const storageVersion = JSON.parse(text)?.schemaVersion;
    if (storageVersion !== SESSION_STORAGE_VERSION) throw new UnsupportedSessionStorageError(storageVersion);
    const decoded = await filesFor(sessionId).decodeManifest(Buffer.from(text, 'utf8'));
    return { value: earlierManifestAsHistory(decoded.manifest), manifestVersion: decoded.manifest?.schemaVersion, log: decoded.log, parts: decoded.parts };
  };
  const assetStores = new Map();
  const assetStoreFor = (sessionId) => {
    assertSessionId(sessionId);
    if (!assetStores.has(sessionId)) assetStores.set(sessionId, createAssetStore({ directory: join(sessionsDir, `${sessionId}.assets`), createAncestors: createSessionsDir, ...(options.maxAssetBytes === undefined ? {} : { maxAssetBytes: options.maxAssetBytes }) }));
    return assetStores.get(sessionId);
  };

  if (!isAbsolute(sessionsDir)) {
    throw new Error('Captain session store path must be absolute');
  }
  if (typeof createSessionsDir !== 'boolean') {
    throw new TypeError('Captain session store createSessionsDir must be a boolean');
  }
  if (
    explicitHostname !== undefined &&
    (typeof explicitHostname !== 'string' ||
      explicitHostname.trim().length === 0)
  ) {
    throw new Error('Captain session lease hostname must be a non-empty string');
  }
  if (!Number.isSafeInteger(localPid) || localPid <= 0) {
    throw new Error('Captain session lease pid must be a positive integer');
  }
  if (typeof probeProcess !== 'function') {
    throw new Error('Captain session process probe must be a function');
  }

  const recordPathFor = (sessionId) => {
    assertSessionId(sessionId);
    return join(sessionsDir, `${sessionId}.json`);
  };
  const leasePathFor = (sessionId) => {
    assertSessionId(sessionId);
    return join(sessionsDir, `.${sessionId}.lock`);
  };
  const retiredPathFor = (sessionId, ownerToken) => {
    assertSessionId(sessionId);
    assertUuid(ownerToken, 'Captain session lease owner token');
    return join(sessionsDir, `.${sessionId}.lock.retired.${ownerToken}`);
  };

  // DR-111: a manifest replaced while it is read was read whole, but read
  // again so a reader returns the current one; the retry is bounded.
  const readRecord = async (sessionId, options) => {
    for (let attempt = 1; ; attempt++) {
      try { return await readRecordOnce(sessionId, options); }
      catch (cause) { if (attempt >= 3 || !isPrivateFileChange(cause)) throw cause; }
    }
  };
  const readRecordOnce = async (sessionId, { missing = 'error' } = {}) => {
    const path = recordPathFor(sessionId);
    let text;
    try {
      await assertPrivateDirectory(sessionsDir, fs);
      text = await readPrivateRegularFile(path, 0o600, fs, 'record');
    } catch (cause) {
      if (cause?.code === 'ENOENT' && missing === 'undefined') return undefined;
      if (cause?.code === 'ENOENT') {
        throw new CaptainSessionNotFoundError(sessionId, path);
      }
      throw new Error(
        `cannot read Captain session ${JSON.stringify(sessionId)} at ${JSON.stringify(path)}: ${errorMessage(cause)}`,
        { cause },
      );
    }
    const context = `Captain session ${JSON.stringify(sessionId)} at ${JSON.stringify(path)}`;
    let value;
    let manifestVersion;
    try {
      ({ value, manifestVersion } = await decodeStoredRoot(text, sessionId));
    } catch (cause) {
      if (cause instanceof UnsupportedSessionStorageError) {
        const message = `${context}: ${cause.message}`;
        // An earlier-format root with a well-formed summary is reported and
        // keeps its place in the predecessor order; any other is invalid.
        const boundary = cause.earlier ? earlierOrderingBoundary(text, sessionId) : undefined;
        if (boundary !== undefined) throw new CaptainSessionRecordNonresumableError(cause.storageVersion, message, boundary, cause.message);
        throw new Error(message, { cause });
      }
      throw new Error(
        `${context} is not valid JSON: ${errorMessage(cause)}`,
        { cause },
      );
    }
    const history = value?.state === 'history-only';
    let record;
    try {
      record = history ? validateSessionManifest(value) : recoveryFromManifest(value);
    } catch (cause) {
      throw new Error(`${context} is invalid: ${errorMessage(cause)}`, {
        cause,
      });
    }
    if (record.sessionId !== sessionId) {
      throw new Error(
        `Captain session file ${JSON.stringify(path)} contains record ` +
          JSON.stringify(record.sessionId),
      );
    }
    if (history) {
      throw new CaptainSessionRecordNonresumableError(manifestVersion, `${context}: ${record.reason}`, captainSessionOrderingBoundary(record), record.reason);
    }
    return record;
  };

  const readStoredManifest = async (sessionId) => {
    for (let attempt = 1; ; attempt++) {
      try { return await readStoredManifestOnce(sessionId); }
      catch (cause) { if (attempt >= 3 || !isPrivateFileChange(cause)) throw cause; }
    }
  };
  const readStoredManifestOnce = async (sessionId) => {
    let bytes;
    try { await assertPrivateDirectory(sessionsDir, fs); bytes = await readPrivateRegularFile(recordPathFor(sessionId), 0o600, fs, 'record'); }
    catch (cause) { if (cause?.code === 'ENOENT') throw new CaptainSessionNotFoundError(sessionId, recordPathFor(sessionId)); throw cause; }
    const { value, log } = await decodeStoredRoot(bytes, sessionId);
    if (value.sessionId !== sessionId) throw new Error('session manifest identity does not match its filename');
    return { manifest: value.schemaVersion === SESSION_MANIFEST_VERSION ? validateSessionManifest(value) : value, log, bytes };
  };
  const readManifest = async (sessionId) => (await readStoredManifest(sessionId)).manifest;
  const prepare = async () => {
    const skipped = await prepareSessionPermissions(sessionsDir, fs);
    let names; try { names = await fs.readdir(sessionsDir); } catch (cause) { if (cause?.code === 'ENOENT') return; throw cause; }
    for (const name of names) {
      if (skipped.has(name.split('.')[0])) continue;
      if (name.endsWith('.assets') && SESSION_ID_PATTERN.test(name.slice(0, -7))) await assetStoreFor(name.slice(0, -7)).prepare();
      for (const suffix of ['.replay', '.blobs']) {
        if (name.endsWith(suffix) && SESSION_ID_PATTERN.test(name.slice(0, -suffix.length))) await filesFor(name.slice(0, -suffix.length)).prepare();
      }
    }
  };
  // DR-111: a history is the log's complete lines, any unfinished final
  // line, and the first damaged boundary; with the manifest's binding it
  // also reports whether the bound prefix verifies.
  const readLogHistory = async (sessionId, { afterSeq = 0, binding } = {}) => {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new Error('history afterSeq must be a nonnegative safe integer');
    await assertPrivateDirectory(sessionsDir, fs);
    const read = await filesFor(sessionId).readLog(binding === undefined ? {} : { binding });
    const history = parseSessionHistory(Buffer.concat([read.lines, read.partial]), afterSeq);
    const damaged = read.damage !== undefined && history.damage === undefined
      ? { incomplete: true, pendingTail: false, damage: { seq: history.lastReadableSeq + 1, offset: read.damage.offset, reason: read.damage.reason } } : {};
    return Object.freeze({ ...history, ...damaged, missing: read.absent === true, ...(read.bound ? { bound: read.bound } : {}) });
  };
  const readHistory = async (sessionId, options = {}) => {
    assertSessionId(sessionId);
    return readLogHistory(sessionId, { afterSeq: options.afterSeq ?? 0 });
  };
  const validate = async (sessionId, context = {}) => {
    const { manifest, log } = await readStoredManifest(sessionId);
    const history = await readLogHistory(sessionId, { binding: log });
    return validateSessionHistory({ sessionId, manifest, history, context, openAsset: (reference) => assetStoreFor(sessionId).openAsset(reference) });
  };

  const read = (sessionId) => readRecord(sessionId);

  const readStream = async (sessionId, options) => {
    assertSessionId(sessionId);
    const afterSeq = validateReplayReadOptions(options);
    const previous = replayReadQueues.get(sessionId) ?? Promise.resolve();
    const operation = previous.then(() =>
      readReplayStream({
        sessionsDir,
        afterSeq,
        cursor: replayReadCursors.get(sessionId),
        fs, files: filesFor(sessionId),
      }),
    );
    const drained = operation.then(
      (result) => {
        if (result.cursor === undefined) {
          replayReadCursors.delete(sessionId);
        } else {
          replayReadCursors.set(sessionId, result.cursor);
        }
        return undefined;
      },
      () => undefined,
    );
    replayReadQueues.set(sessionId, drained);
    void drained.then(() => {
      if (replayReadQueues.get(sessionId) === drained) {
        replayReadQueues.delete(sessionId);
      }
    });
    const result = await operation;
    return result.value;
  };

  const listRecords = async ({
    onLegacyRecord,
    onLegacyOrderingBoundary,
    onInvalidRecord,
    skipInvalidRecords = false,
  } = {}) => {
    if (
      onLegacyRecord !== undefined &&
      typeof onLegacyRecord !== 'function'
    ) {
      throw new Error(
        'Captain session legacy-record observer must be a function',
      );
    }
    if (
      onLegacyOrderingBoundary !== undefined &&
      typeof onLegacyOrderingBoundary !== 'function'
    ) {
      throw new Error(
        'Captain session legacy ordering-boundary observer must be a function',
      );
    }
    if (
      onInvalidRecord !== undefined &&
      typeof onInvalidRecord !== 'function'
    ) {
      throw new Error(
        'Captain session invalid-record observer must be a function',
      );
    }
    if (typeof skipInvalidRecords !== 'boolean') {
      throw new Error(
        'Captain session invalid-record skip option must be a boolean',
      );
    }
    let names;
    try {
      await assertPrivateDirectory(sessionsDir, fs);
      names = await fs.readdir(sessionsDir);
    } catch (cause) {
      if (cause?.code === 'ENOENT') {
        return [];
      }
      throw new Error(`cannot list Captain sessions: ${errorMessage(cause)}`);
    }
    const candidates = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const sessionId = name.slice(0, -'.json'.length);
      if (!SESSION_ID_PATTERN.test(sessionId)) continue;
      // Canonically named records are store-owned. Corruption must not make
      // --continue silently select an older logical session.
      try {
        candidates.push(await readRecord(sessionId));
      } catch (error) {
        if (error instanceof CaptainSessionRecordNonresumableError) {
          if (error.orderingBoundary) await onLegacyOrderingBoundary?.(error.orderingBoundary);
          await onLegacyRecord?.(
            Object.freeze({
              sessionId,
              path: recordPathFor(sessionId),
              schemaVersion: error.schemaVersion,
              reason: error.reason,
            }),
          );
          continue;
        }
        if (skipInvalidRecords) {
          await onInvalidRecord?.(
            Object.freeze({
              sessionId,
              path: recordPathFor(sessionId),
              reason: errorMessage(error),
            }),
          );
          continue;
        }
        throw error;
      }
    }
    return candidates;
  };

  const latest = async ({ onLegacyRecord, preferredCwd } = {}) => {
    let preferredPassedOver = false;
    const candidates = sortCaptainSessionRecords(
      await listRecords({
        onLegacyRecord,
        onLegacyOrderingBoundary: ({ cwd }) => {
          if (cwd === preferredCwd) preferredPassedOver = true;
        },
      }),
    );
    const preferred = candidates.find(({ cwd }) => cwd === preferredCwd);
    if (preferred !== undefined) return preferred;
    // DR-041: another folder's session never stands in for one of this folder.
    if (preferredPassedOver) {
      throw new Error(`the sessions saved for ${preferredCwd} cannot be continued: begin a new one, or name another with --session <id>`);
    }
    if (candidates.length === 0) {
      throw new Error('no resumable Captain session exists');
    }
    return candidates[0];
  };

  const readSummary = async (sessionId) =>
    projectPlaybookSessionSummary(validateSessionManifest(await readManifest(sessionId)));

  const listSummaries = async () => {
    const sessions = [], skipped = [];
    let names;
    try { await assertPrivateDirectory(sessionsDir, fs); names = await fs.readdir(sessionsDir); }
    catch (cause) { if (cause?.code === 'ENOENT') return { sessions, skipped }; throw cause; }
    for (const name of names.sort()) {
      const sessionId = name.slice(0, -5);
      if (!name.endsWith('.json') || !SESSION_ID_PATTERN.test(sessionId)) continue;
      try { sessions.push(await readSummary(sessionId)); }
      catch (cause) { skipped.push({ sessionId, reason: errorMessage(cause) }); }
    }
    return Object.freeze({ sessions: Object.freeze(sortCaptainSessionRecords(sessions)), skipped: Object.freeze(skipped) });
  };

  const scanAdoptionPredecessor = async (
    target,
    { onLegacyRecord, onInvalidRecord, mayAdoptFrom = async () => true, leasedSessionId } = {},
  ) => {
    let orderingUnproved = false;
    const legacyOrderingBoundaries = [];
    const observeInvalid = async (record) => {
      await onInvalidRecord?.(record);
      if (await mayAdoptFrom(record.sessionId)) orderingUnproved = true;
    };
    const records = await listRecords({
      onLegacyRecord,
      onLegacyOrderingBoundary: (record) => {
        legacyOrderingBoundaries.push(record);
      },
      onInvalidRecord: observeInvalid,
      skipInvalidRecords: true,
    });
    const resumableCandidates = records.filter(
      (candidate) =>
        candidate.sessionId !== target.sessionId &&
        candidate.state === 'settled' &&
        candidate.cwd === target.cwd,
    );
    const resumableById = new Map(
      resumableCandidates.map((candidate) => [candidate.sessionId, candidate]),
    );
    const orderedBoundaries = sortCaptainSessionRecords([
      ...resumableCandidates,
      ...legacyOrderingBoundaries.filter(
        (candidate) =>
          candidate.sessionId !== target.sessionId &&
          candidate.state !== 'uncertain' &&
          candidate.cwd === target.cwd,
      ),
    ]);
    // Skip refusals until the leased predecessor. Withdrawing permission
    // there ends the transfer, even if an older session would be eligible.
    let newestBoundary;
    for (const boundary of orderedBoundaries) {
      if (await mayAdoptFrom(boundary.sessionId)) {
        newestBoundary = boundary;
        break;
      }
      if (boundary.sessionId === leasedSessionId) {
        return { adoptionDeclined: true, newestBoundaryUpdatedAt: boundary.updatedAt };
      }
    }
    const candidate =
      orderingUnproved || newestBoundary === undefined
        ? undefined
        : resumableById.get(newestBoundary.sessionId);
    const adoptionDeclined =
      orderingUnproved ||
      (newestBoundary !== undefined && candidate === undefined);
    // A fully validated legacy record has a trustworthy place in the
    // same-cwd predecessor order even though it cannot resume. Only a record
    // whose contents cannot be validated leaves that order globally unproved.
    return {
      candidate,
      newestBoundaryUpdatedAt: newestBoundary?.updatedAt,
      adoptionDeclined,
    };
  };

  const writeRecord = async (
    recordValue,
    { noReplace, onPublished },
  ) => {
    const writer = portableWriters.get(recordValue.sessionId);
    const checkpointed = await writer?.checkpoint(recordValue);
    const record = checkpointed?.manifest;
    if (record === undefined) throw new Error('session persistence requires its owning lifecycle');
    const destination = recordPathFor(record.sessionId);
    await ensurePrivateDirectory(sessionsDir, fs, mayCreateDirectory);

    if (noReplace) {
      await assertPathMissing(
        destination,
        fs,
        `Captain session ${JSON.stringify(record.sessionId)} already exists`,
      );
    } else {
      await assertPrivateRegularPath(destination, 0o600, fs, 'record');
    }

    // DR-111: the manifest file holds the logical manifest whole, with the
    // log prefix its checkpoint binds; any blob parts are durable first.
    const prepared = await filesFor(record.sessionId).prepareManifest(record, checkpointed.log);
    const encoded = prepared.bytes;
    const tempId = createTempId();
    assertUuid(tempId, 'Captain session temporary id');
    const temporary = join(
      sessionsDir,
      `.${record.sessionId}.${localPid}.${tempId}.tmp`,
    );
    let handle;
    let ownsTemporary = false;
    let published = false;
    try {
      handle = await fs.open(temporary, 'wx', 0o600);
      ownsTemporary = true;
      await handle.chmod(0o600);
      const tempStat = await handle.stat();
      if (!tempStat.isFile() || !privatePermissions(tempStat, 0o600, temporary)) {
        throw new Error('Captain session temporary path is not a private regular file');
      }
      await handle.writeFile(encoded);
      await handle.sync();
      await handle.close();
      handle = undefined;

      if (noReplace) {
        try {
          await fs.link(temporary, destination);
          published = true;
          onPublished?.();
        } catch (cause) {
          if (cause?.code === 'EEXIST') {
            throw new Error(
              `Captain session ${JSON.stringify(record.sessionId)} already exists`,
            );
          }
          throw cause;
        }
        // Once the no-replace link exists, failure to remove the ignored temp
        // name cannot make the logical publication fail or become ambiguous.
        try {
          await fs.unlink(temporary);
          ownsTemporary = false;
        } catch {
          // Leave only this unpredictable store-owned temp path behind.
        }
      } else {
        await renameWithRetry(temporary, destination, fs);
        ownsTemporary = false;
        published = true;
        onPublished?.();
      }
      await syncDirectory(sessionsDir, fs);
      await writer.published(record, { log: checkpointed.log, parts: prepared.parts, bytes: encoded });
      return record;
    } catch (cause) {
      try {
        await handle?.close();
      } catch {
        // Preserve the persistence failure.
      }
      if (ownsTemporary && !published) {
        try {
          await fs.unlink(temporary);
        } catch {
          // Preserve the persistence failure and never broaden cleanup.
        }
      }
      throw cause;
    }
  };

  const deleteRecord = async (sessionId) => {
    // DR-111: a session in an earlier physical format stays unchanged; the
    // conversion command, or an earlier version, owns its files.
    let stored;
    try { stored = JSON.parse(await readPrivateRegularFile(recordPathFor(sessionId), 0o600, fs, 'record')); }
    catch (cause) { if (cause?.code !== 'ENOENT' && !(cause instanceof SyntaxError)) throw cause; }
    if (stored !== undefined && stored?.schemaVersion !== SESSION_STORAGE_VERSION) throw new UnsupportedSessionStorageError(stored?.schemaVersion);
    const assetsDirectory = join(sessionsDir, `${sessionId}.assets`);
    try {
      await assertPrivateDirectory(assetsDirectory, fs);
      const names = await fs.readdir(assetsDirectory);
      const owned = names.filter((name) => /^(?:[0-9a-f]{64}(?:\.json)?|\.import-[0-9a-f-]+\.tmp)$/.test(name));
      for (const name of owned) await assertPrivateRegularPath(join(assetsDirectory, name), 0o600, fs, 'session asset');
      for (const name of owned) await fs.unlink(join(assetsDirectory, name));
      // Foreign regular files (Finder or editor files) go with the session; a
      // remaining subdirectory or link keeps the directory, not the session.
      for (const name of names.filter((entry) => !owned.includes(entry))) {
        const path = join(assetsDirectory, name);
        try { const stat = await fs.lstat(path); if (stat.isFile() && !stat.isSymbolicLink()) await fs.unlink(path); }
        catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
      }
      try { await fs.rmdir(assetsDirectory); }
      catch (cause) { if (cause?.code !== 'ENOTEMPTY' && cause?.code !== 'EEXIST') throw cause; }
      await syncDirectory(sessionsDir, fs);
    } catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
    const hintsPath = join(sessionsDir, `${sessionId}.hints.json`);
    try { await assertPrivateRegularPath(hintsPath, 0o600, fs, 'session file'); await fs.unlink(hintsPath); await syncDirectory(sessionsDir, fs); }
    catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
    await filesFor(sessionId).remove();
    await assetStoreFor(sessionId).loadInventory();
    const manifestPath = recordPathFor(sessionId);
    try { await assertPrivateRegularPath(manifestPath, 0o600, fs, 'session file'); await fs.unlink(manifestPath); await syncDirectory(sessionsDir, fs); }
    catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
  };

  const readLeaseDirectory = async (
    sessionId,
    path,
    expectedNames,
  ) => {
    let text;
    try {
      const directoryStat = await fs.lstat(path);
      if (
        directoryStat.isSymbolicLink() ||
        !directoryStat.isDirectory() ||
        !privatePermissions(directoryStat, 0o700, path)
      ) {
        throw new Error('lease path is not a private real directory');
      }
      const names = (await fs.readdir(path)).sort();
      if (
        names.length !== expectedNames.length ||
        expectedNames.some((name, index) => names[index] !== name)
      ) {
        throw new Error('lease directory is incomplete or malformed');
      }
      text = await readPrivateRegularFile(
        join(path, LEASE_OWNER_FILE),
        0o600,
        fs,
        'lease owner',
      );
    } catch (cause) {
      if (cause?.code === 'ENOENT') throw cause;
      throw new Error(
        `cannot inspect Captain session lease: ${errorMessage(cause)}`,
      );
    }
    let value;
    try {
      value = JSON.parse(text);
    } catch (cause) {
      throw new Error(
        `Captain session lease owner is not valid JSON: ${errorMessage(cause)}`,
      );
    }
    const owner = validateLeaseOwner(value);
    if (owner.sessionId !== sessionId) {
      throw new Error('Captain session lease owner id does not match its path');
    }
    return owner;
  };

  const readLeaseOwner = (sessionId, path = leasePathFor(sessionId)) =>
    readLeaseDirectory(sessionId, path, [LEASE_OWNER_FILE]);

  const readLeaseState = async (sessionId) => {
    assertSessionId(sessionId);
    try {
      await assertPrivateDirectory(sessionsDir, fs);
      await fs.lstat(leasePathFor(sessionId));
    } catch (cause) { return cause?.code === 'ENOENT' ? 'idle' : 'unknown'; }
    try {
      const owner = await readLeaseOwner(sessionId);
      if (classifyOwnerMachine(owner.hostname, await localIdentity(), legacyHostname) !== 'local') return 'unknown';
      let state = 'active';
      try { await probeProcess(owner.pid); }
      catch (cause) {
        if (cause?.code !== 'ESRCH') return 'unknown';
        state = 'idle';
      }
      const current = await readLeaseOwner(sessionId);
      return current.ownerToken === owner.ownerToken ? state : 'unknown';
    } catch { return 'unknown'; }
  };

  const activeLeaseErrorFor = async (sessionId, owner) => {
    const machine = classifyOwnerMachine(owner.hostname, await localIdentity(), legacyHostname);
    if (machine === 'foreign') {
      return foreignCaptainSessionLeaseActiveError(
        sessionId,
        owner.hostname,
      );
    }
    if (machine !== 'local') {
      throw new Error(
        `Captain session ${JSON.stringify(sessionId)} lease owner machine ${JSON.stringify(owner.hostname)} cannot be verified`,
      );
    }
    try {
      await probeProcess(owner.pid);
      return new CaptainSessionLeaseActiveError(sessionId, owner.pid);
    } catch (cause) {
      if (cause?.code === 'ESRCH') return undefined;
      throw new Error(
        `Captain session lease owner process cannot be ruled dead: ${errorMessage(cause)}`,
      );
    }
  };

  const readRetiredLease = async (sessionId, path, expectedToken) => {
    const owner = await readLeaseDirectory(
      sessionId,
      path,
      [LEASE_OWNER_FILE],
    );
    if (owner.ownerToken !== expectedToken) {
      throw new Error('Captain session retired lease owner token is mismatched');
    }
    return owner;
  };

  const validateRetiredLeases = async (sessionId) => {
    const prefix = `.${sessionId}.lock.retired`;
    const exactPrefix = `${prefix}.`;
    const names = await fs.readdir(sessionsDir);
    for (const name of names.sort()) {
      if (!name.startsWith(prefix)) continue;
      if (!name.startsWith(exactPrefix)) {
        throw new Error('Captain session retired lease name is malformed');
      }
      const ownerToken = name.slice(exactPrefix.length);
      assertUuid(ownerToken, 'Captain session retired lease token');
      await readRetiredLease(
        sessionId,
        join(sessionsDir, name),
        ownerToken,
      );
    }
  };

  const cleanOwnStage = async (stagePath) => {
    try {
      const ownerPath = join(stagePath, LEASE_OWNER_FILE);
      let ownerStat;
      try {
        ownerStat = await fs.lstat(ownerPath);
      } catch (cause) {
        if (cause?.code !== 'ENOENT') throw cause;
      }
      if (
        ownerStat !== undefined &&
        !ownerStat.isSymbolicLink() &&
        ownerStat.isFile()
      ) {
        await fs.unlink(ownerPath);
      }
      await fs.rmdir(stagePath);
    } catch {
      // Preserve the acquisition failure. Never scan or broaden cleanup.
    }
  };

  const makeLeaseStage = async (sessionId) => {
    await ensurePrivateDirectory(sessionsDir, fs, mayCreateDirectory);
    const ownerToken = createLeaseToken();
    assertUuid(ownerToken, 'Captain session lease owner token');
    const retiredPath = retiredPathFor(sessionId, ownerToken);
    await assertPathMissing(
      retiredPath,
      fs,
      'Captain session lease owner token was already retired',
    );
    const stagePath = join(
      sessionsDir,
      `.${sessionId}.lock.stage.${ownerToken}`,
    );
    await assertPathMissing(
      stagePath,
      fs,
      'Captain session lease owner token is already staged',
    );
    const owner = validateLeaseOwner({
      schemaVersion: LEASE_SCHEMA_VERSION,
      kind: LEASE_KIND,
      sessionId,
      ownerToken,
      pid: localPid,
      hostname: await localIdentity(),
      acquiredAt: timestampFrom(now(), 'lease timestamp'),
    });
    let handle;
    let created = false;
    try {
      await mkdirPrivate(stagePath, fs);
      created = true;
      await fs.chmod(stagePath, 0o700);
      const stageStat = await fs.lstat(stagePath);
      if (
        stageStat.isSymbolicLink() ||
        !stageStat.isDirectory() ||
        !privatePermissions(stageStat, 0o700, stagePath)
      ) {
        throw new Error('Captain session lease stage is not a private directory');
      }
      handle = await fs.open(join(stagePath, LEASE_OWNER_FILE), 'wx', 0o600);
      await handle.chmod(0o600);
      const ownerStat = await handle.stat();
      if (!ownerStat.isFile() || !privatePermissions(ownerStat, 0o600, join(stagePath, LEASE_OWNER_FILE))) {
        throw new Error('Captain session lease owner is not a private regular file');
      }
      await handle.writeFile(`${JSON.stringify(owner)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await syncDirectory(stagePath, fs);
      return { owner, stagePath };
    } catch (cause) {
      try {
        await handle?.close();
      } catch {
        // Preserve the stage failure.
      }
      if (created) await cleanOwnStage(stagePath);
      throw cause;
    }
  };

  const retireObservedLease = async (sessionId, observedOwner) => {
    const owner = validateLeaseOwner(observedOwner);
    if (owner.sessionId !== sessionId) {
      throw new Error('Captain session lease owner id changed before retirement');
    }
    const canonicalPath = leasePathFor(sessionId);
    const retiredPath = retiredPathFor(sessionId, owner.ownerToken);
    await assertPathMissing(
      retiredPath,
      fs,
      'Captain session lease retired path is already occupied',
    );
    try {
      await fs.rename(canonicalPath, retiredPath);
    } catch (cause) {
      throw new Error(
        `Captain session lease changed before retirement: ${errorMessage(cause)}`,
      );
    }
    const retiredOwner = await readLeaseDirectory(
      sessionId,
      retiredPath,
      [LEASE_OWNER_FILE],
    );
    if (retiredOwner.ownerToken !== owner.ownerToken) {
      throw new Error('Captain session retired lease owner token changed');
    }
    await syncDirectory(sessionsDir, fs);
    return retiredPath;
  };

  const publishLeaseStage = async (sessionId, stage, onRenamed) => {
    const canonicalPath = leasePathFor(sessionId);
    await validateRetiredLeases(sessionId);
    try {
      await assertPathMissing(
        canonicalPath,
        fs,
        'Captain session lease became active before publication',
      );
      // Program-created canonical lease directories are nonempty. Therefore a
      // racing rename cannot replace one; it fails closed instead. Static empty
      // or malformed destinations are rejected by the preflight above.
      await fs.rename(stage.stagePath, canonicalPath);
      onRenamed();
    } catch (cause) {
      try {
        const winner = await readLeaseOwner(sessionId);
        const active = await activeLeaseErrorFor(sessionId, winner);
        if (active !== undefined) throw active;
      } catch (winnerCause) {
        if (isActiveLeaseError(winnerCause)) {
          throw winnerCause;
        }
      }
      throw new Error(
        `Captain session lease publication lost its race: ${errorMessage(cause)}`,
      );
    }
    await syncDirectory(sessionsDir, fs);
    const publishedOwner = await readLeaseOwner(sessionId);
    if (publishedOwner.ownerToken !== stage.owner.ownerToken) {
      throw new Error('Captain session lease publication owner token changed');
    }
    return publishedOwner;
  };

  const acquire = async (sessionId, management = false, includeEarlier = false) => {
    assertSessionId(sessionId);
    const skipped = await prepareSessionPermissions(sessionsDir, fs, sessionId, includeEarlier);
    if (skipped.has(sessionId)) throw new UnsupportedSessionStorageError(skipped.get(sessionId));
    await assetStoreFor(sessionId).prepare();
    await filesFor(sessionId).prepare();
    let stage;
    let stagePublished = false;
    try {
      stage = await makeLeaseStage(sessionId);
      const canonicalPath = leasePathFor(sessionId);
      let existing;
      try {
        existing = await readLeaseOwner(sessionId);
      } catch (cause) {
        if (cause?.code !== 'ENOENT') throw cause;
      }

      if (existing !== undefined) {
        if (existing.ownerToken === stage.owner.ownerToken) {
          throw new Error('Captain session lease owner token was reused');
        }
        const active = await activeLeaseErrorFor(sessionId, existing);
        if (active !== undefined) throw active;
        await retireObservedLease(sessionId, existing);
      } else {
        // Preserve the explicit local solely for easier audit of the no-owner
        // publication boundary.
        void canonicalPath;
      }

      await publishLeaseStage(sessionId, stage, () => {
        stagePublished = true;
      });
      if (management) {
        let released = false;
        const assertOwner = async () => {
          if (released) throw new Error('session management lease was released');
          const current = await readLeaseOwner(sessionId);
          if (current.ownerToken !== stage.owner.ownerToken) throw new Error('session management ownership changed');
          return current;
        };
        return Object.freeze({ sessionId, ownerToken: stage.owner.ownerToken, assertOwner, async release() {
          if (released) return;
          const current = await assertOwner();
          await retireObservedLease(sessionId, current);
          released = true;
        } });
      }
      return await createLease({
        sessionId,
        owner: stage.owner,
        sessionsDir,
        files: filesFor(sessionId),
        readStoredManifest,
        replayFs: fs,
        readReplayStream: (options) => readStream(sessionId, options),
        readRecord,
        readManifest,
        readHistory,
        validateSession: validate,
        portableWriters,
        assetStore: assetStoreFor(sessionId),
        writeRecord,
        deleteRecord,
        scanAdoptionPredecessor,
        acquireSession: acquire,
        readLeaseOwner,
        retireObservedLease,
        validateRetiredLeases,
        now,
      });
    } catch (cause) {
      let cleanupError;
      if (stage !== undefined && stagePublished) {
        try {
          const current = await readLeaseOwner(sessionId);
          if (current.ownerToken === stage.owner.ownerToken) {
            await retireObservedLease(sessionId, current);
          }
        } catch (error) {
          cleanupError = error;
        }
      } else if (stage !== undefined) {
        await cleanOwnStage(stage.stagePath);
      }
      if (cleanupError !== undefined) {
        throw new AggregateError(
          [cause, cleanupError],
          `cannot acquire Captain session ${JSON.stringify(sessionId)} lease without leaving ownership uncertain`,
        );
      }
      if (isActiveLeaseError(cause)) throw cause;
      throw new Error(
        `cannot acquire Captain session ${JSON.stringify(sessionId)} lease: ${errorMessage(cause)}`,
      );
    }
  };

  const remove = async (sessionId) => {
    const lease = await acquire(sessionId, true);
    let failure;
    try { await lease.assertOwner(); await deleteRecord(sessionId); }
    catch (cause) { failure = { cause }; throw cause; }
    finally { await releaseInOrder([lease], failure, `cannot delete Captain session ${JSON.stringify(sessionId)} without leaving ownership uncertain`); }
  };

  const exportBundle = async (sessionId) => {
    assertSessionId(sessionId);
    for (let attempt = 0; attempt < 3; attempt++) {
      let manifestText;
      try {
      manifestText = await readPrivateRegularFile(recordPathFor(sessionId), 0o600, fs, 'record');
      const decoded = await decodeStoredRoot(manifestText, sessionId);
      const manifest = validateSessionManifest(decoded.value);
      // DR-111: the bundle is the manifest, every segment and the blob
      // parts referenced; the bound prefix verifies segment by segment.
      await assertPrivateDirectory(sessionsDir, fs);
      const read = await filesFor(sessionId).readLog({ binding: decoded.log });
      if (read.damage !== undefined || manifest.replay.incomplete) throw new Error('session bundle replay checkpoint is incomplete or corrupt');
      const replayBytes = read.lines;
      const history = { ...parseSessionHistory(replayBytes), missing: read.absent, bound: read.bound };
      const validation = await validateSessionHistory({
        sessionId, manifest, history, openAsset: (reference) => assetStoreFor(sessionId).openAsset(reference),
      });
      if (!validation.integrityValid) throw new Error(`session bundle replay checkpoint is incomplete or corrupt: ${validation.reasons.join('; ')}`);
      let end = 0;
      for (let seq = 0; seq < manifest.replay.seq; seq++) {
        const next = replayBytes.indexOf(10, end);
        if (next === -1) throw new Error('session bundle is missing its checkpoint replay prefix');
        end = next + 1;
      }
      const replay = replayBytes.subarray(0, end);
      const assets = [];
      const files = new Map(filesFor(sessionId).inventory(Buffer.from(manifestText, 'utf8'), decoded.parts, read).map(({ path, byteLength }) => [path, byteLength]));
      for (const reference of manifest.assets?.entries ?? []) {
        const hash = reference.assetId.slice(7);
        assets.push(Object.freeze({ assetId: reference.assetId, path: hash, metadataPath: `${hash}.json`, byteLength: reference.byteLength }));
        for (const name of [hash, `${hash}.json`]) {
          const path = `${sessionId}.assets/${name}`;
          files.set(path, (await assertPrivateRegularPath(join(sessionsDir, path), 0o600, fs, 'asset')).size);
        }
      }
      if (manifestText !== await readPrivateRegularFile(recordPathFor(sessionId), 0o600, fs, 'record')) continue;
      return Object.freeze({ sessionId, manifest: Buffer.from(manifestText, 'utf8'), replay,
        assets: Object.freeze(assets), files: Object.freeze([...files].map(([path, byteLength]) => Object.freeze({path, byteLength}))) });
      } catch (cause) {
        if (cause?.privateFileChanged === true) continue;
        // A settlement may remove blob parts after this export pinned the
        // manifest that used them. Retry only a proved manifest change;
        // missing or corrupt dependencies of an unchanged one still fail.
        if (manifestText !== undefined) {
          let current;
          try { current = await readPrivateRegularFile(recordPathFor(sessionId), 0o600, fs, 'record'); }
          catch (changed) { if (changed?.privateFileChanged === true) continue; throw cause; }
          if (current !== manifestText) continue;
        }
        throw cause;
      }
    }
    throw new Error('session changed while exporting its bundle; retry');
  };

  return Object.freeze({
    sessionsDir,
    readAsset: (sessionId, reference, options) => assetStoreFor(sessionId).readAsset(reference, options),
    openAsset: (sessionId, reference, options) => assetStoreFor(sessionId).openAsset(reference, options),
    describeAsset: (sessionId, assetId) => assetStoreFor(sessionId).describeAsset(assetId),
    exportBundle,
    prepare,
    readManifest,
    readHistory,
    readLeaseState,
    validate,
    delete: remove,
    listSummaries,
    readSummary,
    read,
    readStream,
    latest,
    acquire,
    acquireManagement: (sessionId) => acquire(sessionId, true, true),
  });
}

async function readReplayStream({
  sessionsDir,
  afterSeq,
  cursor,
  fs,
  files,
}) {
  let forceFullRead = false;
  let snapshot;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      snapshot = await readReplaySnapshot({
        sessionsDir,
        afterSeq,
        cursor,
        forceFullRead,
        fs, files,
      });
      break;
    } catch (cause) {
      if (!(cause instanceof ReplaySnapshotChangedError) || attempt === 1) {
        throw cause;
      }
      if (cursor !== undefined) cursor.reusable = false;
      forceFullRead = true;
    }
  }

  if (snapshot === undefined) {
    throw new Error('replay stream changed during both read snapshots');
  }
  if (snapshot.absent) {
    if (cursor !== undefined) cursor.reusable = false;
    if (cursor !== undefined && cursor.sequence > 0) {
      throw new Error('replay stream rolled back below its observed prefix');
    }
    if (afterSeq !== 0) {
      throw new Error(
        `replay stream afterSeq ${afterSeq} exceeds last readable sequence 0`,
      );
    }
    return {
      cursor: undefined,
      value: freezeReplayReadResult([], 0),
    };
  }

  const initialSequence = snapshot.incremental ? cursor.sequence : 0;
  const initialDigest = snapshot.incremental
    ? cursor.digest
    : EMPTY_REPLAY_PREFIX_DIGEST;
  const parsed = parseReplayLines(
    snapshot.bytes,
    initialSequence,
    initialDigest,
    snapshot.incremental ? undefined : cursor?.sequence,
  );
  const lastReadableSeq = parsed.sequence;

  if (!snapshot.incremental && cursor !== undefined && cursor.sequence > 0) {
    if (
      lastReadableSeq < cursor.sequence ||
      parsed.observedDigest !== cursor.digest
    ) {
      throw new Error('replay stream rolled back or changed its observed prefix');
    }
  }
  if (afterSeq > lastReadableSeq) {
    throw new Error(
      `replay stream afterSeq ${afterSeq} exceeds last readable sequence ${lastReadableSeq}`,
    );
  }

  // DR-111: the cursor is the log position after the last complete line
  // this store verified; a later read continues from it.
  const nextCursor = {
    position: snapshot.position,
    sequence: lastReadableSeq,
    digest: parsed.digest,
    reusable: true,
  };
  const entries = parsed.entries.filter((entry) => entry.seq > afterSeq);
  return {
    cursor: nextCursor,
    value: freezeReplayReadResult(entries, lastReadableSeq),
  };
}

async function readReplaySnapshot({
  sessionsDir,
  afterSeq,
  cursor,
  forceFullRead,
  fs,
  files,
}) {
  try {
    await assertPrivateDirectory(sessionsDir, fs);
  } catch (cause) {
    if (cause?.code === 'ENOENT') return { absent: true };
    throw cause;
  }
  // DR-111: the log needs no manifest; a reader that verified a prefix
  // continues from its position and verifies only what follows.
  const incrementalWanted = !forceFullRead && cursor !== undefined && cursor.reusable &&
    cursor.position !== undefined && cursor.position !== null && afterSeq >= cursor.sequence;
  let read;
  try {
    read = incrementalWanted ? await files.readLog({ from: { ...cursor.position, seq: cursor.sequence } }) : await files.readLog();
    if (read.reset) {
      cursor.reusable = false;
      read = await files.readLog();
    }
  } catch (cause) {
    if (cause?.privateFileChanged) throw new ReplaySnapshotChangedError(cause.message);
    throw cause;
  }
  // A cursor whose segment was replaced or truncated below its position
  // never resumes: a later read validates from byte zero.
  if (cursor?.position && !read.reset) {
    const segment = read.absent ? undefined : read.segments.find(({ name }) => name === cursor.position.name);
    if (segment === undefined ? !incrementalWanted : !sameFileIdentity(segment.identity, cursor.position.identity) || segment.size < cursor.position.offset) cursor.reusable = false;
  }
  if (read.absent) return { absent: true };
  if (read.damage !== undefined) throw new Error(`replay stream is damaged: ${read.damage.reason}`);
  return { absent: false, bytes: read.lines, incremental: incrementalWanted && cursor.reusable, position: read.end };
}

function parseReplayLines(bytes, initialSequence, initialDigest, observedSeq) {
  const entries = [];
  let sequence = initialSequence;
  let digest = initialDigest;
  let observedDigest = observedSeq === 0 ? initialDigest : undefined;
  let lineStart = 0;

  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0x0a) continue;
    const line = bytes.subarray(lineStart, index);
    const entry = parseReplayEnvelope(line, sequence + 1);
    sequence = entry.seq;
    digest = digestReplayEntry(digest, entry);
    if (sequence === observedSeq) observedDigest = digest;
    entries.push(entry);
    lineStart = index + 1;
  }

  return {
    completeBytes: lineStart,
    digest,
    entries,
    observedDigest,
    sequence,
  };
}

function parseReplayEnvelope(bytes, expectedSequence) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new Error(
      `replay stream sequence ${expectedSequence} is not valid UTF-8: ${errorMessage(cause)}`,
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new Error(
      `replay stream sequence ${expectedSequence} is not valid JSON: ${errorMessage(cause)}`,
    );
  }
  const envelope = requireRecord(
    snapshotJsonValue(parsed, `replay stream sequence ${expectedSequence}`),
    `replay stream sequence ${expectedSequence}`,
  );
  exactOptionalKeys(
    envelope,
    ['v', 'seq', 'record'],
    ['role'],
    `replay stream sequence ${expectedSequence}`,
  );
  if (envelope.v !== RECORDS_STREAM_VERSION) {
    throw new Error(
      `replay stream sequence ${expectedSequence} version must be ${RECORDS_STREAM_VERSION}`,
    );
  }
  if (!Number.isSafeInteger(envelope.seq) || envelope.seq <= 0) {
    throw new Error(
      `replay stream sequence ${expectedSequence} seq must be a positive safe integer`,
    );
  }
  if (envelope.seq !== expectedSequence) {
    throw new Error(
      `replay stream expected sequence ${expectedSequence}, received ${envelope.seq}`,
    );
  }
  if (envelope.role !== undefined && typeof envelope.role !== 'string') {
    throw new Error(
      `replay stream sequence ${expectedSequence} role must be a string`,
    );
  }
  requireRecord(
    envelope.record,
    `replay stream sequence ${expectedSequence} record`,
  );
  return envelope;
}

function validateReplayReadOptions(options) {
  if (
    options === undefined ||
    isExactUndefinedReplayReadOption(options)
  ) {
    return 0;
  }
  const value = requireRecord(
    snapshotJsonValue(options, 'replay stream read options'),
    'replay stream read options',
  );
  exactOptionalKeys(value, [], ['afterSeq'], 'replay stream read options');
  const afterSeq = Object.hasOwn(value, 'afterSeq') ? value.afterSeq : 0;
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) {
    throw new Error(
      'replay stream read options afterSeq must be a nonnegative safe integer',
    );
  }
  return afterSeq;
}

function isExactUndefinedReplayReadOption(options) {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options)
  ) {
    return false;
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(options);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length !== 1 || keys[0] !== 'afterSeq') return false;
  const descriptor = descriptors.afterSeq;
  return (
    descriptor.enumerable &&
    Object.hasOwn(descriptor, 'value') &&
    descriptor.value === undefined
  );
}

function freezeReplayReadResult(entries, lastReadableSeq) {
  return Object.freeze({
    entries: Object.freeze(entries),
    lastReadableSeq,
  });
}

function projectPlaybookSessionSummary(record) {
  return Object.freeze({
    schemaVersion: record.schemaVersion,
    sessionId: record.sessionId,
    state: record.state,
    cwd: record.cwd,
    updatedAt: record.updatedAt,
  });
}

function freezeReplayLeaseReadResult(
  entries,
  lastReadableSeq,
  lastDurableSeq,
  incomplete,
) {
  return Object.freeze({
    entries: Object.freeze(entries),
    lastReadableSeq,
    lastDurableSeq,
    incomplete,
  });
}

function digestReplayEntry(previous, entry) {
  return createHash('sha256')
    .update(previous)
    .update('\u0000')
    .update(canonicalReplayJson(entry))
    .digest('hex');
}

function canonicalReplayJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalReplayJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalReplayJson(value[key])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function isPrivateHints(value, key) {
  if (!value || typeof value !== 'object') return false;
  return (Object.hasOwn(value, 'jobs') || Object.hasOwn(value, 'players')) &&
    ((Object.hasOwn(value, 'checkpointSha256') && Object.hasOwn(value, 'sessionId')) ||
      key === 'hints' || key === 'sessionHints' || key === 'providerHints');
}

function sanitizeReplayValue(value, path, ancestors, scope = 'record') {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${path} must contain a finite JSON number`);
    }
    if (Object.is(value, -0)) {
      throw new TypeError(`${path} must not contain negative zero`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      throw new TypeError(`${path} must be a plain JSON array`);
    }
    if (ancestors.has(value)) {
      throw new TypeError(`${path} must not contain a JSON cycle`);
    }
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some((key) => typeof key === 'symbol')) {
      throw new TypeError(`${path} must not contain symbol-keyed properties`);
    }
    const lengthDescriptor = descriptors.length;
    if (
      lengthDescriptor === undefined ||
      !Object.hasOwn(lengthDescriptor, 'value') ||
      !Number.isSafeInteger(lengthDescriptor.value) ||
      lengthDescriptor.value < 0
    ) {
      throw new TypeError(`${path} must be a plain JSON array`);
    }
    const length = lengthDescriptor.value;
    const nextAncestors = new Set(ancestors).add(value);
    const copy = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = descriptors[String(index)];
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        !Object.hasOwn(descriptor, 'value')
      ) {
        throw new TypeError(`${path} must not be a sparse JSON array`);
      }
      if (scope !== 'content' && isPrivateHints(descriptor.value)) continue;
      copy.push(
        sanitizeReplayValue(
          descriptor.value,
          `${path}[${index}]`,
          nextAncestors,
          scope,
        ),
      );
    }
    const extra = keys.find(
      (key) =>
        typeof key === 'string' &&
        key !== 'length' &&
        (!Number.isSafeInteger(Number(key)) ||
          Number(key) < 0 ||
          Number(key) >= length ||
          String(Number(key)) !== key),
    );
    if (extra !== undefined) {
      throw new TypeError(`${path}.${extra} is not a JSON array index`);
    }
    return Object.freeze(copy);
  }
  if (value === null || typeof value !== 'object') {
    throw new TypeError(`${path} must be a JSON value`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${path} must be a JSON value`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path} must not contain a JSON cycle`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.some((key) => typeof key === 'symbol')) {
    throw new TypeError(`${path} must not contain symbol-keyed properties`);
  }
  const nextAncestors = new Set(ancestors).add(value);
  // Cligent session IDs are provider continuations. Playbook trace and
  // checkpoint session IDs are logical identities and must survive.
  const type = descriptors.type?.value;
  const adapterEvent = scope !== 'content' &&
    typeof type === 'string' && typeof descriptors.agent?.value === 'string' &&
    Number.isFinite(descriptors.timestamp?.value) && Object.hasOwn(descriptors, 'payload');
  const provider = scope === 'provider' || scope === 'identity' || adapterEvent;
  const observed = type === 'captain_event' || type === 'player_event';
  const copy = {};
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    if (key === 'resumeToken' || key === 'playerResumeTokens') continue;
    if (provider && (['sessionid', 'nativesessionid', 'threadid', 'conversationid'].includes(key.replaceAll('_', '').toLowerCase()) || (scope === 'identity' && key === 'id'))) continue;
    const descriptor = descriptors[key];
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !Object.hasOwn(descriptor, 'value')
    ) {
      throw new TypeError(
        `${path}.${key} must be an enumerable JSON data property`,
      );
    }
    if (key === 'resume' && typeof descriptor.value === 'string') continue;
    if (scope !== 'content' && isPrivateHints(descriptor.value, key)) continue;
    if (descriptor.value === undefined) continue;
    Object.defineProperty(copy, key, {
      value: sanitizeReplayValue(
        descriptor.value,
        `${path}.${key}`,
        nextAncestors,
        scope === 'content' || (provider && (key === 'input' || key === 'output'))
          ? 'content'
          : provider
            ? ['session', 'thread', 'conversation'].includes(key) ? 'identity' : 'provider'
            : observed && key === 'event' ? 'provider' : 'record',
      ),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return Object.freeze(copy);
}

async function createLease({
  sessionId,
  owner,
  sessionsDir,
  files,
  readStoredManifest,
  replayFs,
  readReplayStream,
  readRecord,
  readManifest,
  readHistory,
  validateSession,
  portableWriters,
  assetStore,
  writeRecord,
  deleteRecord,
  scanAdoptionPredecessor,
  acquireSession,
  readLeaseOwner,
  retireObservedLease,
  validateRetiredLeases,
  now,
}) {
  let released = false;
  let operationTail = Promise.resolve();
  let releasing = false;
  const ownerChecks = new Set();

  // All lifecycle and step writes share one order, including
  // calls from parallel players. A failed write does not poison the queue.
  const runExclusive = (operation) => {
    if (releasing) return Promise.reject(new Error('Captain session lease is releasing'));
    const run = operationTail.then(() => {
      if (released) throw new Error('Captain session lease was already released');
      return operation();
    });
    operationTail = run.then(() => undefined, () => undefined);
    return run;
  };

  const assertOwnerUnchecked = async () => {
    if (released) throw new Error('Captain session lease was already released');
    const current = await readLeaseOwner(sessionId);
    if (current.ownerToken !== owner.ownerToken) {
      throw new Error('Captain session lease is owned by a different token');
    }
    return current;
  };

  const assertOwner = () => {
    if (releasing) return Promise.reject(new Error('Captain session lease is releasing'));
    // This reads only the lease token. Parallel players must not compete
    // for the mutation guard, but release must still join admitted reads.
    const check = assertOwnerUnchecked();
    ownerChecks.add(check);
    return check.finally(() => ownerChecks.delete(check));
  };

  let contextSeq;
  let previousManifest;
  // DR-111: the log prefix the published manifest binds, and the blob parts
  // its spilled values use.
  let previousLog;
  let publishedParts = [];
  const hintsPath = join(sessionsDir, `${sessionId}.hints.json`);
  let manifestBytes;
  let persisted = { jobs: {} };
  try {
    const stored = await readStoredManifest(sessionId);
    previousManifest = stored.manifest; previousLog = stored.log; contextSeq = previousManifest.contextSeq;
    manifestBytes = stored.bytes;
    try {
      const value = JSON.parse(await readPrivateRegularFile(hintsPath, 0o600, replayFs, 'hints'));
      const { jobs, captain } = validateSessionHints(value, manifestBytes, previousManifest);
      persisted = { jobs, ...(captain && { captain }) };
    } catch { /* Portable recovery is independent of provider hints. */ }
  } catch (cause) {
    // A fresh lease can start without a manifest. An unreadable existing
    // manifest cannot establish which bytes the writer may repair.
    if (!(cause instanceof CaptainSessionNotFoundError)) throw cause;
  }
  // A history-only session and a manifest of another number take no write, so
  // no writer is made: even opening the log would cut an unfinished last line.
  if (previousManifest !== undefined && previousManifest.schemaVersion !== SESSION_MANIFEST_VERSION) {
    throw new Error(`unsupported session manifest schema ${previousManifest.schemaVersion}`);
  }
  if (previousManifest?.state === 'history-only') throw new Error(previousManifest.reason);

  const replayWriter = await createLeaseReplayWriter({
    sessionId,
    sessionsDir,
    fs: replayFs,
    assertOwner: assertOwnerUnchecked,
    readStream: readReplayStream,
    files,
    binding: previousLog,
    checkpoint: previousManifest?.replay,
  });
  // DR-111: the writer keeps the asset inventory it verified here and the
  // imports it made since, so a publication reads no asset.
  await assetStore.loadInventory();

  // DR-109: the writer's verified prefix answers both history questions a
  // checkpoint asks, the applicable context and the durable prefix's digest,
  // without reading the log; without one, the complete log is read.
  const verifiedPrefix = () => replayWriter.verifiedPrefix();
  const contextEntries = async () => verifiedPrefix()?.contexts ?? (await readHistory(sessionId)).entries;

  const recordContext = async (value) => {
    const context = validateSessionContext(value);
    if (contextSeq !== undefined && contextSeq !== null) {
      const previous = (await contextEntries()).find((entry) => entry.seq === contextSeq)?.record;
      if (previous) {
        const { timestamp: _previousTimestamp, ...oldContext } = previous;
        const { timestamp: _newTimestamp, ...newContext } = context;
        if (isDeepStrictEqual(oldContext, newContext)) return contextSeq;
      }
    }
    await replayWriter.append(context);
    await replayWriter.checkpoint();
    const status = replayWriter.status();
    if (status.incomplete || status.lastDurableSeq === null) throw new Error('cannot persist session execution context');
    contextSeq = status.lastDurableSeq;
    return contextSeq;
  };
  const checkpoint = async (value) => {
    const recovery = validateCaptainSessionRecord(value);
    const required = contextFromRecovery(recovery);
    let contexts;
    try { contexts = await contextEntries(); } catch { /* Preserve the last proven context on replay failure. */ }
    const applicable = contexts?.findLast(({ record }) =>
      record.type === 'session_context' && record.contextVersion === 1 &&
      record.captainId === required.captainId && isDeepStrictEqual(record.configuration, required.configuration));
    if (applicable) contextSeq = applicable.seq;
    else if (contextSeq === undefined || contextSeq === null || !replayWriter.status().incomplete) await recordContext(required);
    await replayWriter.checkpoint();
    const status = replayWriter.status();
    const durable = verifiedPrefix()?.durable;
    let history;
    try { history = durable === undefined ? await readHistory(sessionId) : { digests: { [durable.seq]: durable.sha256 }, incomplete: false }; }
    catch { history = { digests: [], incomplete: true }; }
    const durableSeq = status.lastDurableSeq ?? previousManifest?.replay?.seq ?? 0;
    const seq = history.digests[durableSeq] === undefined ? previousManifest?.replay?.seq ?? 0 : durableSeq;
    const digest = (status.lastDurableSeq === null ? previousManifest?.replay?.sha256 : history.digests[seq])
      ?? previousManifest?.replay?.sha256 ?? EMPTY_REPLAY_SHA256;
    const replay = { seq, sha256: digest, incomplete: previousManifest?.replay?.incomplete === true || status.incomplete || history.incomplete || history.digests[seq] === undefined };
    const entries = assetStore.inventoryEntries();
    const assets = entries.length === 0 ? undefined : { version: 1, entries };
    const manifest = manifestFromRecovery(recovery, replay, contextSeq, assets);
    // The log prefix this checkpoint's sequence binds: the writer's durable
    // prefix, or else the one the published manifest already binds.
    const durableLog = replayWriter.durableLog();
    const log = durableLog !== undefined && durableLog.seq === seq ? durableLog.binding
      : previousLog !== undefined && seq === (previousManifest?.replay?.seq ?? 0) ? previousLog
        : seq === 0 ? EMPTY_LOG_BINDING : undefined;
    if (log === undefined) throw new Error('session checkpoint has no bound replay log prefix');
    return { manifest, log };
  };
  // A snapshot is never proof of a provider acknowledgement. Keep new
  // results private until settlement, carrying only unused hints through
  // intermediate writes (including discard and predecessor transfer).
  let eligible = structuredClone(persisted);
  const writeHints = async (hints) => {
    const value = { v: 2, sessionId, checkpointSha256: sha256(manifestBytes), ...hints };
    validateSessionHints(value, manifestBytes, previousManifest);
    await writePrivateJson(hintsPath, value, replayFs);
    persisted = hints;
  };
  portableWriters.set(sessionId, { checkpoint, sync: replayWriter.checkpoint, published: async (manifest, physical) => {
    previousManifest = manifest; previousLog = physical.log; publishedParts = physical.parts;
    manifestBytes = physical.bytes;
    const settled = manifest.state === 'settled';
    const hints = structuredClone(settled ? eligible : persisted);
    const roots = jobIds(manifest);
    for (const id of Object.keys(hints.jobs)) if (!roots.has(id)) delete hints.jobs[id];
    if (settled) eligible = structuredClone(hints);
    if (!hints.captain && !Object.keys(hints.jobs).length &&
        !persisted.captain && !Object.keys(persisted.jobs).length &&
        (!settled || !manifest.snapshot.sequences.journal)) return;
    try { await writeHints(hints); }
    catch {
      // The previous sidecar no longer matches. Never promote a failed
      // publication from a later copy of the same checkpoint.
      persisted = { jobs: {} };
      eligible = { jobs: {} };
    }
  } });
  const readHints = () => runExclusive(async () => {
    await assertOwnerUnchecked();
    return structuredClone(persisted);
  });
  const acknowledgeHint = (participantId, token, rootId) => {
    if (typeof token !== 'string' || !token.length) return;
    if (participantId === 'captain') eligible.captain = { kind: 'pinned', token };
    else {
      assertUuid(rootId, 'player hint root');
      (eligible.jobs[rootId] ??= {})[participantId] = token;
    }
  };
  const moveHints = (source, target) => {
    assertUuid(target, 'adopted player hint root');
    if (eligible.jobs[source]) {
      eligible.jobs[target] = eligible.jobs[source];
      delete eligible.jobs[source];
    }
  };
  const clearHint = (participantId, rootId) => runExclusive(async () => {
    await assertOwnerUnchecked();
    const remove = (hints) => {
      if (participantId === 'captain') {
        if (!hints.captain) return false;
        delete hints.captain;
      } else {
        assertUuid(rootId, 'player hint root');
        const players = hints.jobs[rootId];
        if (!players || !Object.hasOwn(players, participantId)) return false;
        delete players[participantId];
        if (!Object.keys(players).length) delete hints.jobs[rootId];
      }
      return true;
    };
    remove(eligible);
    const next = structuredClone(persisted);
    if (remove(next)) await writeHints(next);
  });
  const assertContinuable = async (context = {}) => {
    const result = await validateSession(sessionId, context);
    if (!result.resumable) throw new Error(result.reasons.join('; '));
    return result;
  };
  const append = (record, role) => replayWriter.append(
    contextSeq !== undefined && record?.type !== 'session_context' && typeof record?.type === 'string' && Number.isFinite(record?.timestamp)
      ? { ...record, contextSeq } : record,
    role,
  );

  const finishSettlement = async (record) => {
    await replayWriter.checkpoint();
    // DR-111: only the lease holder, at settlement, removes blob parts that
    // neither the published manifest nor the log references.
    try { await replayWriter.removeUnreferencedBlobs(publishedParts); }
    catch { /* An unreferenced part costs space only; a later settlement retries. */ }
    return validateCaptainSessionRecord(projectRecovery(record));
  };

  const read = () =>
    runExclusive(async () => {
      await assertOwnerUnchecked();
      const record = await readRecord(sessionId, { missing: 'undefined' });
      await assertOwnerUnchecked();
      return record;
    });

  const freshSettledRecord = ({
    cwd,
    structuralProjection,
    executionProjection,
    snapshot,
  } = {}) => {
    const initial = validateFreshBoundary({
      cwd,
      structuralProjection,
      snapshot,
    });
    const applied = assertCaptainSessionExecutionCompatible(
      initial.structuralProjection,
      executionProjection,
    );
    const createdAt = timestampFrom(now(), 'session timestamp');
    const updatedAt = nextTimestamp(now(), createdAt);
    return validateCaptainSessionRecord({
      schemaVersion: SESSION_MANIFEST_VERSION,
      kind: CAPTAIN_SESSION_RECORD_KIND,
      state: 'settled',
      sessionId,
      createdAt,
      updatedAt,
      cwd: initial.cwd,
      structuralProjection: initial.structuralProjection,
      lastAppliedExecutionProjection: applied,
      snapshot: initial.snapshot,
      retainedGenerations: {},
    });
  };

  const laterTimestamp = (left, right) =>
    right !== undefined && Date.parse(right) > Date.parse(left) ? right : left;

  const emptyFreshTargetAfter = (target, predecessorUpdatedAt) => {
    if (predecessorUpdatedAt === undefined) return target;
    return settledRecordWithRetainedGenerations(
      target,
      {},
      nextTimestamp(
        now(),
        laterTimestamp(target.updatedAt, predecessorUpdatedAt),
      ),
    );
  };

  const publishEmptyFreshTarget = async (target) => {
    try {
      await assertOwnerUnchecked();
      await writeRecord(target, {
        noReplace: true,
      });
    } catch (cause) {
      throw new Error(
        `cannot publish empty Captain session adoption target: ${errorMessage(cause)}`,
        { cause },
      );
    }
  };

  const useAcquiredSession = async (sourceSessionId, operation) => {
    const sourceLease = await acquireSession(sourceSessionId);
    let result;
    let operationFailed = false;
    let operationError;
    try {
      result = await operation(sourceLease);
    } catch (cause) {
      operationFailed = true;
      operationError = cause;
    }
    try {
      await sourceLease.release();
    } catch (releaseError) {
      if (operationFailed) {
        throw new AggregateError(
          [operationError, releaseError],
          'Captain session adoption predecessor operation failed and its lease could not be released',
        );
      }
      throw releaseError;
    }
    if (operationFailed) throw operationError;
    return result;
  };

  const useAvailableSession = async (sourceSessionId, operation) => {
    try {
      return await useAcquiredSession(sourceSessionId, operation);
    } catch (error) {
      if (error instanceof CaptainSessionLeaseActiveError) return undefined;
      throw error;
    }
  };

  const initializeSettledWithPredecessor = (options = {}) =>
    runExclusive(async () => {
      const target = freshSettledRecord(options);
      const mayAdoptFrom = checkedAdoptionChoice(options.mayAdoptFrom);
      if (options.context !== undefined) await recordContext(options.context);
      await assertOwnerUnchecked();
      if (
        (await readRecord(sessionId, { missing: 'undefined' })) !== undefined
      ) {
        throw new Error(
          `Captain session ${JSON.stringify(sessionId)} already exists`,
        );
      }
      const reportedSkippedRecords = new Set();
      const reportOnce = (observer, label) => {
        if (observer === undefined) return undefined;
        if (typeof observer !== 'function') {
          throw new Error(`Captain session ${label} observer must be a function`);
        }
        return async (record) => {
          const key = `${record.sessionId}\u0000${record.path}`;
          if (reportedSkippedRecords.has(key)) return;
          reportedSkippedRecords.add(key);
          await observer(record);
        };
      };
      // The scan is repeated while the source lease is held, so the host's
      // answer is asked again for the session this one would rewrite.
      const predecessorScanOptions = {
        mayAdoptFrom,
        onLegacyRecord: reportOnce(
          options.onLegacyRecord,
          'legacy-record',
        ),
        onInvalidRecord: reportOnce(
          options.onInvalidRecord,
          'invalid-record',
        ),
      };
      const initialScan = await scanAdoptionPredecessor(
        target,
        predecessorScanOptions,
      );
      if (initialScan.adoptionDeclined) {
        const emptyTarget = emptyFreshTargetAfter(
          target,
          initialScan.newestBoundaryUpdatedAt,
        );
        await publishEmptyFreshTarget(emptyTarget);
        await assertOwnerUnchecked();
        return emptyTarget;
      }
      const selected = initialScan.candidate;
      if (selected === undefined) {
        await publishEmptyFreshTarget(target);
        await assertOwnerUnchecked();
        return target;
      }

      let result = await useAvailableSession(
        selected.sessionId,
        async (sourceLease) => {
          const rescanOptions = { ...predecessorScanOptions, leasedSessionId: selected.sessionId };
          const source = await sourceLease.read();
          if (source === undefined) {
            const currentScan = await scanAdoptionPredecessor(
              target,
              rescanOptions,
            );
            return {
              kind: 'declined',
              predecessorUpdatedAt: laterTimestamp(
                selected.updatedAt,
                currentScan.newestBoundaryUpdatedAt,
              ),
            };
          }
          await assertOwnerUnchecked();
          if (
            (await readRecord(sessionId, { missing: 'undefined' })) !==
            undefined
          ) {
            throw new Error('Captain session adoption target changed');
          }
          const currentScan = await scanAdoptionPredecessor(
            target,
            rescanOptions,
          );
          if (currentScan.candidate?.sessionId !== source.sessionId) {
            return {
              kind: 'declined',
              predecessorUpdatedAt: laterTimestamp(
                source.updatedAt,
                currentScan.newestBoundaryUpdatedAt,
              ),
            };
          }

          const retainedGenerations = source.retainedGenerations ?? {};
          try {
            assertAdoptionTransferEnvelope(
              source.structuralProjection,
              target.structuralProjection,
              retainedGenerations,
            );
          } catch {
            return {
              kind: 'declined',
              predecessorUpdatedAt: source.updatedAt,
            };
          }
          if (Object.keys(retainedGenerations).length === 0) {
            return {
              kind: 'empty',
              predecessorUpdatedAt: source.updatedAt,
            };
          }

          const sourceNext = settledRecordWithRetainedGenerations(
            source,
            {},
            nextTimestamp(now(), source.updatedAt),
          );
          const targetTimestampFloor =
            Date.parse(target.updatedAt) > Date.parse(sourceNext.updatedAt)
              ? target.updatedAt
              : sourceNext.updatedAt;
          const targetNext = settledRecordWithRetainedGenerations(
            target,
            retainedGenerations,
            nextTimestamp(now(), targetTimestampFloor),
          );

          const inheritedAssets = new Map(Object.values(retainedGenerations).flatMap((generation) => generation.frames.flatMap((frame) => frame.attachments ?? [])).map((reference) => [reference.assetId, reference]));
          for (const reference of inheritedAssets.values()) await assetStore.copyAsset(sourceLease, reference);
          await sourceLease.assertOwner();
          await assertOwnerUnchecked();
          let sourcePublished = false;
          try {
            await writeRecord(sourceNext, {
              noReplace: false,
              onPublished: () => {
                sourcePublished = true;
              },
            });
          } catch (cause) {
            throw new Error(
              `cannot clear Captain session adoption predecessor: ${errorMessage(cause)}`,
              { cause },
            );
          }
          if (!sourcePublished) {
            throw new Error(
              'Captain session adoption predecessor clear did not publish',
            );
          }
          await sourceLease.assertOwner();
          await assertOwnerUnchecked();

          let targetPublished = false;
          try {
            await writeRecord(targetNext, {
              noReplace: true,
              onPublished: () => {
                targetPublished = true;
              },
            });
          } catch (cause) {
            if (!targetPublished) {
              try {
                await sourceLease.assertOwner();
                await assertOwnerUnchecked();
                await writeRecord(source, { noReplace: false });
                await sourceLease.assertOwner();
                await assertOwnerUnchecked();
              } catch (rollbackError) {
                throw new AggregateError(
                  [cause, rollbackError],
                  'Captain session adoption transfer failed and its predecessor could not be restored',
                );
              }
            }
            throw new Error(
              `cannot install Captain session adoption generations: ${errorMessage(cause)}`,
              { cause },
            );
          }
          await sourceLease.assertOwner();
          await assertOwnerUnchecked();
          return { kind: 'transferred', target: targetNext };
        },
      );
      if (result === undefined) {
        result = {
          kind: 'declined',
          predecessorUpdatedAt: selected.updatedAt,
        };
      }

      if (result.kind === 'transferred') return result.target;
      await assertOwnerUnchecked();
      if (
        (await readRecord(sessionId, { missing: 'undefined' })) !== undefined
      ) {
        throw new Error('Captain session adoption target changed');
      }
      const emptyTarget = emptyFreshTargetAfter(
        target,
        result.predecessorUpdatedAt,
      );
      await publishEmptyFreshTarget(emptyTarget);
      await assertOwnerUnchecked();
      return emptyTarget;
    });

  const abandonFreshSettled = ({ expected: value } = {}) =>
    runExclusive(async () => {
      const expected = validateCaptainSessionRecord(value);
      if (expected.sessionId !== sessionId) {
        throw new Error('fresh Captain session abandonment id is mismatched');
      }
      assertFreshAdoptionTarget(expected);
      await assertOwnerUnchecked();
      const current = await readRecord(sessionId, { missing: 'undefined' });
      if (!isDeepStrictEqual(current, expected)) return false;
      await assertOwnerUnchecked();
      await replayWriter.closeLog();
      await deleteRecord(sessionId);
      await assertOwnerUnchecked();
      return true;
    });

  const beginTurn = ({
    input,
    attachments,
    attemptId,
    attemptedExecutionProjection,
  } = {}) =>
    runExclusive(async () => {
      assertAcceptedInput(input, attachments);
      assertUuid(attemptId, 'Captain session attempt id');
      const attempted = validateCaptainSessionExecutionProjection(
        attemptedExecutionProjection,
        'Captain session attempted execution projection',
      );
      await assertOwnerUnchecked();
      await assertContinuable();
      const prior = await readRecord(sessionId, { missing: 'undefined' });
      if (prior === undefined) {
        throw new Error('Captain session does not exist for continuation');
      }
      if (prior.state !== 'settled') {
        throw new Error('Captain session already has an uncertain turn');
      }
      const timestamp = nextTimestamp(now(), prior.updatedAt);
      const record = validateCaptainSessionRecord({
        schemaVersion: SESSION_MANIFEST_VERSION,
        kind: CAPTAIN_SESSION_RECORD_KIND,
        state: 'uncertain',
        sessionId,
        createdAt: prior.createdAt,
        updatedAt: timestamp,
        cwd: prior.cwd,
        structuralProjection: prior.structuralProjection,
        lastAppliedExecutionProjection:
          prior.lastAppliedExecutionProjection,
        snapshot: prior.snapshot,
        ...retainedGenerationsMember(prior),
        uncertain: {
          baseUpdatedAt: prior.updatedAt,
          input,
          ...(attachments?.length ? { attachments: validateAssetRefs(attachments) } : {}),
          attemptId,
          markedAt: timestamp,
          attemptedExecutionProjection: attempted,
        },
      });
      await assertOwnerUnchecked();
      await writeRecord(record, { noReplace: false });
      await assertOwnerUnchecked();
      return record;
    });

  const beginRetry = ({ expectedAttemptId, nextAttemptId } = {}) =>
    runExclusive(async () => {
      assertUuid(expectedAttemptId, 'Captain session expected attempt id');
      assertUuid(nextAttemptId, 'Captain session next attempt id');
      if (expectedAttemptId === nextAttemptId) {
        throw new Error('Captain session retry requires a fresh attempt id');
      }
      await assertOwnerUnchecked();
      await assertContinuable();
      const prior = await requireUncertainRecord(
        await readRecord(sessionId, { missing: 'undefined' }),
        expectedAttemptId,
      );
      const timestamp = nextTimestamp(now(), prior.updatedAt);
      const record = validateCaptainSessionRecord({
        schemaVersion: SESSION_MANIFEST_VERSION,
        kind: CAPTAIN_SESSION_RECORD_KIND,
        state: 'uncertain',
        sessionId,
        createdAt: prior.createdAt,
        updatedAt: timestamp,
        cwd: prior.cwd,
        structuralProjection: prior.structuralProjection,
        lastAppliedExecutionProjection:
          prior.lastAppliedExecutionProjection,
        snapshot: prior.snapshot,
        ...retainedGenerationsMember(prior),
        uncertain: {
          baseUpdatedAt: prior.uncertain.baseUpdatedAt,
          ...(prior.uncertain.progress === undefined ? {} : { progress: prior.uncertain.progress }),
          input: prior.uncertain.input,
          ...(prior.uncertain.attachments === undefined ? {} : { attachments: prior.uncertain.attachments }),
          attemptId: nextAttemptId,
          markedAt: timestamp,
          attemptedExecutionProjection:
            prior.uncertain.attemptedExecutionProjection,
        },
      });
      await assertOwnerUnchecked();
      await writeRecord(record, { noReplace: false });
      await assertOwnerUnchecked();
      return record;
    });

  const settle = ({ attemptId, snapshot, retentionUpdates = [] } = {}) =>
    runExclusive(async () => {
      assertUuid(attemptId, 'Captain session attempt id');
      const updates = validateRetainedGenerationUpdates(retentionUpdates);
      await assertOwnerUnchecked();
      const prior = await requireUncertainRecord(
        await readRecord(sessionId, { missing: 'undefined' }),
        attemptId,
      );
      // Validate before projection so removing a token cannot legalize bad input.
      const rawSnapshot = assertPlaybookCaptainShellSnapshot(snapshot);
      const rawRetained = applyRetainedGenerationUpdates(
        prior.retainedGenerations ?? {}, updates, prior.structuralProjection);
      validateRetainedGenerations(rawRetained, prior.structuralProjection);
      const projected = projectRecovery({ ...prior, snapshot: rawSnapshot,
        retainedGenerations: rawRetained,
      });
      // Acknowledgement proves a token exists. Settlement decides whether
      // the Captain can still use it, needs journal catch-up or must reseed.
      const onPublished = () => {
        const conversation = rawSnapshot.captain.conversation;
        const previous = eligible.captain;
        const token = previous?.kind === 'pinned' ? previous.token : previous?.resume;
        if (conversation.kind === 'needsCatchUp' &&
            (conversation.resume === false || conversation.resume === token)) {
          eligible.captain = conversation;
        } else if (conversation.kind !== 'pinned' ||
                   previous?.kind !== 'pinned' || conversation.token !== previous.token) {
          delete eligible.captain;
        }
      };
      const record = validateCaptainSessionRecord({
        schemaVersion: SESSION_MANIFEST_VERSION,
        kind: CAPTAIN_SESSION_RECORD_KIND,
        state: 'settled',
        sessionId,
        createdAt: prior.createdAt,
        updatedAt: nextTimestamp(now(), prior.updatedAt),
        cwd: prior.cwd,
        structuralProjection: prior.structuralProjection,
        lastAppliedExecutionProjection:
          prior.uncertain.attemptedExecutionProjection,
        snapshot: projected.snapshot,
        retainedGenerations: projected.retainedGenerations,
      });
      await assertOwnerUnchecked();
      // DR-111: turn settlement seals the open replay segment.
      await replayWriter.seal();
      await writeRecord(record, { noReplace: false, onPublished });
      await assertOwnerUnchecked();
      return finishSettlement(record);
    });

  const recordProgress = (value) => runExclusive(async () => {
    const change = requireRecord(snapshotJsonValue(value, 'Captain progress change'), 'Captain progress change');
    exactOptionalKeys(change, [], ['snapshot', 'step'], 'Captain progress change');
    const writesSnapshot = Object.hasOwn(change, 'snapshot');
    await assertOwnerUnchecked();
    const prior = await readRecord(sessionId, { missing: 'undefined' });
    if (prior?.state !== 'uncertain') {
      throw new Error('Saving progress requires an active uncertain turn');
    }
    const progress = structuredClone(prior.uncertain.progress ?? { snapshot: null, steps: [], positionStepId: null });
    const newStepStart = change.step && !Object.hasOwn(change.step, 'result') && !Object.hasOwn(change.step, 'reply') && !progress.steps.some(({ id }) => id === change.step.id);
    if (writesSnapshot) {
      progress.snapshot = change.snapshot;
      progress.positionStepId = change.snapshot !== null && newStepStart ? change.step.id : null;
    }
    if (change.step !== undefined) {
      const step = snapshotJsonValue(change.step, 'Captain step');
      const index = progress.steps.findIndex(({ id }) => id === step.id);
      if (index < 0) {
        if (!writesSnapshot) throw new Error('A step start requires its position or explicit null');
        if (Object.hasOwn(step, 'result') && !['completion', 'answer'].includes(step.kind)) throw new Error('A step result requires its saved start');
        if (Object.hasOwn(step, 'reply')) throw new Error('A step reply requires its saved start');
        progress.steps.push(step);
      } else {
        // Each fact of a step is added by a save of its own, in order: the
        // reply after the start, the result last.
        const { result, reply, backgroundTasks, workerEvidence, ...start } = step;
        const { result: priorResult, reply: priorReply, backgroundTasks: priorTasks, workerEvidence: priorEvidence, ...priorStart } = progress.steps[index];
        const addsReply = priorReply === undefined && reply !== undefined;
        if (!isDeepStrictEqual(start, priorStart) ||
            (addsReply ? result !== undefined || priorResult !== undefined
              : reply !== priorReply || !isDeepStrictEqual(priorTasks, backgroundTasks) || !isDeepStrictEqual(priorEvidence, workerEvidence)) ||
            (priorResult !== undefined && !isDeepStrictEqual(priorResult, result))) {
          throw new Error('A saved step cannot be replaced');
        }
        progress.steps[index] = step;
      }
    }
    const record = validateCaptainSessionRecord(projectRecovery({
      ...prior, uncertain: { ...prior.uncertain, progress },
    }));
    await assertOwnerUnchecked();
    await writeRecord(record, { noReplace: false });
    await assertOwnerUnchecked();
  });

  const discard = ({ attemptId } = {}) =>
    runExclusive(async () => {
      assertUuid(attemptId, 'Captain session attempt id');
      await assertOwnerUnchecked();
      const prior = await requireUncertainRecord(
        await readRecord(sessionId, { missing: 'undefined' }),
        attemptId,
      );
      if (!isUncertainTurnDiscardable(prior)) {
        throw new Error('Recorded work must be restored and reported; the turn cannot be discarded');
      }
      await assertOwnerUnchecked();
      // Restore the prior recovery baseline while retaining attempt history.
      const record = validateCaptainSessionRecord({
        schemaVersion: SESSION_MANIFEST_VERSION,
        kind: CAPTAIN_SESSION_RECORD_KIND,
        state: 'settled',
        sessionId,
        createdAt: prior.createdAt,
        updatedAt: prior.uncertain.baseUpdatedAt,
        cwd: prior.cwd,
        structuralProjection: prior.structuralProjection,
        lastAppliedExecutionProjection:
          prior.lastAppliedExecutionProjection,
        snapshot: prior.snapshot,
        ...retainedGenerationsMember(prior),
      });
      await writeRecord(record, { noReplace: false });
      await assertOwnerUnchecked();
      return record;
    });

  const release = () => {
    if (released || releasing) return Promise.reject(new Error(`Captain session lease is ${released ? 'released' : 'releasing'}`));
    replayWriter.closeAppendAdmission();
    const pending = runExclusive(async () => {
      try {
        await Promise.allSettled([...ownerChecks]);
        await replayWriter.prepareRelease();
        if (replayWriter.status().incomplete && previousManifest?.replay?.incomplete !== true) {
          const record = await readRecord(sessionId, { missing: 'undefined' });
          if (record !== undefined) await writeRecord(record, { noReplace: false });
        }
        const current = await assertOwnerUnchecked();
        await retireObservedLease(sessionId, current);
        released = true;
        portableWriters.delete(sessionId);
        return replayWriter.status();
      } finally {
        releasing = false;
      }
    });
    releasing = true;
    return pending;
  };

  return Object.freeze({
    sessionId,
    ownerToken: owner.ownerToken,
    append,
    importAsset: (input) => runExclusive(async () => { await assertOwnerUnchecked(); return assetStore.importAsset(input); }),
    resolveAttachments: (references, options) => runExclusive(async () => { await assertOwnerUnchecked(); if (!Array.isArray(references)) throw new TypeError('attachments must be an array'); return Promise.all(references.map((reference) => assetStore.resolveAttachment(reference, options))); }),
    readAsset: (reference, options) => assetStore.readAsset(reference, options),
    openAsset: (reference, options) => assetStore.openAsset(reference, options),
    describeAsset: (assetId) => assetStore.describeAsset(assetId),
    recordContext,
    readHints,
    moveHints,
    acknowledgeHint,
    clearHint,
    assertContinuable,
    readManifest: () => readManifest(sessionId),
    readStream: replayWriter.read,
    streamStatus: replayWriter.status,
    read,
    initializeSettledWithPredecessor,
    abandonFreshSettled,
    beginTurn,
    beginRetry,
    recordProgress,
    settle,
    discard,
    assertOwner,
    release,
  });
}

// session-storage-28: only an exact `true` admits a session and only an exact
// `false` skips it. Any other answer fails the launch before a record changes.
function checkedAdoptionChoice(mayAdoptFrom) {
  if (mayAdoptFrom === undefined) return undefined;
  if (typeof mayAdoptFrom !== 'function') {
    throw new TypeError('mayAdoptFrom must be a function');
  }
  return async (sessionId) => {
    const answer = await mayAdoptFrom(sessionId);
    if (typeof answer !== 'boolean') {
      throw new TypeError('mayAdoptFrom must return a boolean');
    }
    return answer;
  };
}

export function validateCaptainSessionExecutionProjection(
  value,
  path = 'Captain session execution projection',
) {
  const projection = requireRecord(snapshotJsonValue(value, path), path);
  validateCaptainSessionProjection(projection, { path, structural: false });
  return projection;
}

export function validateCaptainSessionStructuralProjection(
  value,
  path = 'Captain session structural projection',
) {
  const projection = requireRecord(snapshotJsonValue(value, path), path);
  validateCaptainSessionProjection(projection, { path, structural: true });
  return projection;
}

export function projectCaptainSessionStructure(value) {
  const execution = validateCaptainSessionExecutionProjection(value);
  const fixedAgent = (agent) => ({
    adapter: agent.adapter,
    ...(agent.instruction === undefined
      ? {}
      : { instruction: agent.instruction }),
    ...(agent.permissions === undefined
      ? {}
      : { permissions: agent.permissions }),
  });
  return validateCaptainSessionStructuralProjection(
    {
      schemaVersion: CAPTAIN_SESSION_STRUCTURAL_PROJECTION_SCHEMA_VERSION,
      ...(execution.scopedWorkflowId === undefined ? {} : { scopedWorkflowId: execution.scopedWorkflowId }),
      captain: fixedAgent(execution.captain),
      players: execution.players.map(({ id, ...agent }) => ({
        id,
        ...fixedAgent(agent),
      })),
      catalog: Object.fromEntries(
        Object.entries(execution.catalog).map(([id, item]) => [
          id,
          {
            id: item.id,
            from: item.from,
            manifestCommand: item.manifestCommand,
            command: item.command,
            intent: item.intent,
            artifactSchema: item.artifactSchema,
            requiredRoleIds: item.requiredRoleIds,
            concurrentRoleSets: item.concurrentRoleSets,
            roles: Object.fromEntries(
              Object.entries(item.roles).map(([roleId, binding]) => [
                roleId,
                { playerId: binding.playerId },
              ]),
            ),
            options: item.options,
          },
        ]),
      ),
    },
  );
}

export function assertCaptainSessionExecutionCompatible(
  structuralProjection,
  executionProjection,
) {
  const structural = validateCaptainSessionStructuralProjection(
    structuralProjection,
  );
  const execution = validateCaptainSessionExecutionProjection(
    executionProjection,
  );
  if (!isDeepStrictEqual(projectCaptainSessionStructure(execution), structural)) {
    throw new Error(
      'Captain session execution projection does not reproduce the stored structural projection',
    );
  }
  return execution;
}

export function captainSessionSelectedMembers(value) {
  const structural = validateCaptainSessionStructuralProjection(value);
  return snapshotJsonValue(
    {
      playbookIds: Object.keys(structural.catalog),
      playerIds: referencedPlayerIds(structural.catalog),
    },
    'Captain session selected members',
  );
}

// DR-111: an earlier-format session keeps its place in the same-directory
// predecessor order by the summary its root states in plain JSON; a root
// without a well-formed one has no known place.
function earlierOrderingBoundary(text, sessionId) {
  try {
    const root = JSON.parse(text);
    if (root?.sessionId !== sessionId || typeof root.state !== 'string' || typeof root.cwd !== 'string' || !isAbsolute(root.cwd)) return undefined;
    canonicalTimestamp(root.updatedAt, 'updatedAt');
    return captainSessionOrderingBoundary(root);
  } catch { return undefined; }
}

function captainSessionOrderingBoundary(record) {
  return Object.freeze({
    sessionId: record.sessionId,
    state: record.state,
    cwd: record.cwd,
    updatedAt: record.updatedAt,
  });
}

export function validateCaptainSessionRecord(value) {
  const record = requireRecord(
    snapshotJsonValue(value, 'Captain session record'),
    'Captain session record',
  );
  if (record.state !== 'settled' && record.state !== 'uncertain') {
    throw new Error('Captain session record state is not supported');
  }
  exactOptionalKeys(
    record,
    record.state === 'uncertain'
      ? [...COMMON_RECORD_KEYS, 'uncertain']
      : COMMON_RECORD_KEYS,
    ['retainedGenerations'],
    'Captain session record',
  );
  // The record is the manifest without its portable metadata: one number.
  if (record.schemaVersion !== SESSION_MANIFEST_VERSION) {
    throw new Error(
      `Captain session record schemaVersion must be ${SESSION_MANIFEST_VERSION}`,
    );
  }
  if (record.kind !== CAPTAIN_SESSION_RECORD_KIND) {
    throw new Error('Captain session record kind is not supported');
  }
  assertSessionId(record.sessionId);
  const createdAt = canonicalTimestamp(record.createdAt, 'createdAt');
  const updatedAt = canonicalTimestamp(record.updatedAt, 'updatedAt');
  if (Date.parse(updatedAt) < Date.parse(createdAt)) {
    throw new Error('Captain session record updatedAt precedes createdAt');
  }
  if (record.state === 'settled' && updatedAt === createdAt) {
    throw new Error(
      'settled Captain session updatedAt must follow its creation marker',
    );
  }
  if (!isRecordedAbsolutePath(record.cwd)) throw new Error('Captain session record cwd must be a normalized absolute path');
  const structural = validateCaptainSessionStructuralProjection(
    record.structuralProjection,
    'Captain session record structuralProjection',
  );
  assertCaptainSessionExecutionCompatible(
    structural,
    record.lastAppliedExecutionProjection,
  );
  const snapshot = assertPlaybookCaptainShellSnapshot(record.snapshot);
  assertSnapshotMatchesStructure(snapshot, structural);
  if (Object.hasOwn(record, 'retainedGenerations')) {
    validateRetainedGenerations(record.retainedGenerations, structural);
  }
  if (
    snapshot.captain.sessionId === record.sessionId ||
    snapshot.issuedSessionIds.includes(record.sessionId)
  ) {
    throw new Error(
      'Captain session public id collides with an internal Captain session id',
    );
  }

  if (record.state === 'uncertain') {
    const uncertain = requireRecord(
      record.uncertain,
      'Captain session record uncertain',
    );
    exactOptionalKeys(
      uncertain,
      UNCERTAIN_KEYS,
      ['progress', 'attachments'],
      'Captain session record uncertain',
    );
    canonicalTimestamp(uncertain.baseUpdatedAt, 'uncertain.baseUpdatedAt');
    if (
      Date.parse(uncertain.baseUpdatedAt) <= Date.parse(createdAt) ||
      Date.parse(uncertain.baseUpdatedAt) >= Date.parse(updatedAt)
    ) {
      throw new Error(
        'Captain session uncertain baseUpdatedAt must identify an earlier settled boundary',
      );
    }
    assertAcceptedInput(uncertain.input, uncertain.attachments);
    assertUuid(uncertain.attemptId, 'Captain session attempt id');
    const markedAt = canonicalTimestamp(
      uncertain.markedAt,
      'uncertain.markedAt',
    );
    if (markedAt !== updatedAt) {
      throw new Error(
        'Captain session uncertain markedAt must equal updatedAt',
      );
    }
    assertCaptainSessionExecutionCompatible(
      structural,
      uncertain.attemptedExecutionProjection,
    );
    if (uncertain.progress !== undefined) {
      const progress = requireRecord(uncertain.progress, 'Captain progress');
      exactOptionalKeys(progress, ['snapshot', 'steps'], ['positionStepId'], 'Captain progress');
      if (!Array.isArray(progress.steps)) throw new Error('Captain steps must be an array');
      const ids = new Set();
      const exchangeOrdinals = new Map();
      for (const step of progress.steps) {
        exactOptionalKeys(requireRecord(step, 'Captain step'), ['id', 'kind', 'stateId', 'runtimeSessionId', 'playbookId'], ['result', 'reply', 'backgroundTasks', 'workerEvidence', 'exchange'], 'Captain step');
        assertUuid(step.id, 'Captain step id');
        assertUuid(step.runtimeSessionId, 'Captain step runtime');
        if (ids.has(step.id)) throw new Error('Captain step ids must be unique');
        ids.add(step.id);
        if (!['player', 'captain', 'script', 'preparation', 'investigation', 'completion', 'answer'].includes(step.kind)) throw new Error('Unknown Captain step kind');
        // recovery-18: an investigation's result holds its diagnosis or its failure, never both.
        if (step.kind === 'investigation' && step.result !== undefined) {
          exactOptionalKeys(requireRecord(step.result, 'Investigation result'), [], ['diagnosis', 'failure'], 'Investigation result');
          const held = Object.keys(step.result);
          if (held.length !== 1) throw new Error('An investigation result holds its diagnosis or its failure');
          requireNonblank(step.result[held[0]], held[0] === 'diagnosis' ? 'Investigation diagnosis' : 'Investigation failure');
        }
        if (step.kind === 'investigation' && (step.workerEvidence !== undefined || step.exchange !== undefined)) throw new Error('An investigation names no worker evidence or exchange');
        if (['completion', 'answer'].includes(step.kind) && (!step.result || typeof step.result !== 'object' || Array.isArray(step.result))) throw new Error('A recorded completion or answer requires its result');
        if (step.kind === 'completion') {
          exactOptionalKeys(step.result, ['state'], ['description', 'terminalOutcome', 'retention'], 'Completed root result');
          if (step.result.retention !== undefined && !['clear', 'keep'].includes(step.result.retention)) throw new Error('Completed root retention must be clear or keep');
          if (step.result.state?.status !== 'done' || (step.result.state.stateId !== undefined && step.result.state.stateId !== step.stateId)) throw new Error('Completed root result must name its final state');
          if (step.result.description !== undefined) requireNonblank(step.result.description, 'Completed root description');
          if (step.result.terminalOutcome !== undefined) {
            const terminal = step.result.terminalOutcome;
            exactOptionalKeys(terminal, ['stateId', 'kind'], ['description'], 'Completed root outcome');
            if (terminal.stateId !== step.stateId || !['success', 'failure'].includes(terminal.kind)) throw new Error('Completed root outcome must name its final state and kind');
            if (terminal.description !== undefined) requireNonblank(terminal.description, 'Completed root outcome description');
          }
        }
        if (step.kind === 'answer') {
          exactOptionalKeys(step.result, ['questions', 'instruction'], [], 'Selected answer');
          requireNonblank(step.result.instruction, 'Selected answer instruction');
          if (!Array.isArray(step.result.questions) || !step.result.questions.length) throw new Error('Selected answer requires questions');
          for (const question of step.result.questions) {
            exactOptionalKeys(question, ['asker', 'question'], [], 'Selected answer question');
            if (question.asker?.kind === 'captain') exactOptionalKeys(question.asker, ['kind'], [], 'Selected answer asker');
            else {
              exactOptionalKeys(question.asker, ['kind', 'roleId'], [], 'Selected answer asker');
              if (question.asker.kind !== 'role') throw new Error('Unknown selected answer asker');
              requireCanonicalNonblank(question.asker.roleId, 'Selected answer role');
            }
            requireNonblank(question.question, 'Selected answer question');
          }
        }
        requireCanonicalNonblank(step.stateId, 'Captain step state');
        if (!Object.hasOwn(structural.catalog, step.playbookId)) throw new Error('Captain step names an unknown playbook');
        if (step.reply !== undefined) {
          // recovery-18: only an exchange returns a reply, and no result is
          // accepted from an empty one.
          if (typeof step.reply !== 'string' || step.exchange === undefined) throw new Error('A step reply must be the text an exchange returned');
          if (!step.reply.trim() && typeof step.result?.guard === 'string') throw new Error('No result is accepted from an empty reply');
        }
        if (step.backgroundTasks !== undefined) {
          if (step.reply === undefined) throw new Error('Work left running belongs to a returned reply');
          validatePlayerResult({ status: 'ok', backgroundTasks: step.backgroundTasks }, 'Captain step');
        }
        if (step.workerEvidence !== undefined) {
          if (step.reply === undefined) throw new Error('Worker evidence belongs to a returned reply');
          const evidence = requireRecord(step.workerEvidence, 'Worker evidence');
          exactOptionalKeys(evidence, ['playerId'], [], 'Worker evidence');
          if (!Object.values(structural.catalog[step.playbookId].roles ?? {}).some(({ playerId }) => playerId === evidence.playerId)) {
            throw new Error('Worker evidence must name a player of its playbook');
          }
        }
        if (step.exchange !== undefined) {
          // recovery-18 / call-continuation-16: a player exchange names its
          // call's stable UUID, its one-based place in that call, rising in
          // journal order, and whether it spent the turn's allowance.
          if (step.kind !== 'player') throw new Error('Only a player step records an exchange');
          const exchange = requireRecord(step.exchange, 'Player exchange');
          exactOptionalKeys(exchange, ['operationId', 'ordinal', 'allowance'], [], 'Player exchange');
          assertUuid(exchange.operationId, 'Player exchange operation');
          if (!Number.isSafeInteger(exchange.ordinal) || exchange.ordinal < 1) throw new Error('Player exchange ordinal must be a positive integer');
          if (typeof exchange.allowance !== 'boolean') throw new Error('Player exchange allowance must be a boolean');
          if (exchange.ordinal <= (exchangeOrdinals.get(exchange.operationId) ?? 0)) throw new Error('Player exchange ordinals must rise within their call');
          exchangeOrdinals.set(exchange.operationId, exchange.ordinal);
          // An exchange that delivered no output records how it settled; the
          // one that delivered the step's output records the actor result.
          if (step.result !== undefined && typeof step.result?.guard !== 'string') {
            exactOptionalKeys(requireRecord(step.result, 'Player exchange result'), ['exchange'], ['account'], 'Player exchange result');
            if (!PLAYER_EXCHANGE_SETTLEMENTS.includes(step.result.exchange)) throw new Error('Unknown player exchange settlement');
            if (step.result.account !== undefined) requireNonblank(step.result.account, 'Player exchange account');
          }
        }
      }
      if (progress.positionStepId !== undefined && progress.positionStepId !== null && !ids.has(progress.positionStepId)) throw new Error('Captain progress positionStepId must name a recorded step');
      if (progress.snapshot === null && progress.positionStepId != null) throw new Error('Captain progress positionStepId requires a saved position');
      if (progress.snapshot !== null) {
        const prepared = assertPlaybookCaptainShellSnapshot(progress.snapshot);
        assertSnapshotMatchesStructure(prepared, structural);
        if (!isDeepStrictEqual(prepared.captain, snapshot.captain) ||
            !isDeepStrictEqual(prepared.journal, snapshot.journal) ||
            !isDeepStrictEqual(prepared.sequences, snapshot.sequences)) {
          throw new Error('Saved progress must retain the settled controller');
        }
      }
    }
  }

  return record;
}

function validateFreshBoundary(value) {
  const boundary = requireRecord(
    snapshotJsonValue(value, 'fresh Captain session boundary'),
    'fresh Captain session boundary',
  );
  rejectUnknownOrMissingKeys(
    boundary,
    ['cwd', 'structuralProjection', 'snapshot'],
    'fresh Captain session boundary',
  );
  if (typeof boundary.cwd !== 'string' || !isAbsolute(boundary.cwd)) {
    throw new Error('fresh Captain session cwd must be an absolute path');
  }
  if (resolve(boundary.cwd) !== boundary.cwd) {
    throw new Error('fresh Captain session cwd must be normalized');
  }
  const structural = validateCaptainSessionStructuralProjection(
    boundary.structuralProjection,
    'fresh Captain session structuralProjection',
  );
  const snapshot = assertPlaybookCaptainShellSnapshot(boundary.snapshot);
  assertSnapshotMatchesStructure(snapshot, structural);
  assertTurnZeroSnapshot(snapshot, 'fresh Captain session boundary snapshot');
  return boundary;
}

function assertTurnZeroSnapshot(snapshot, path) {
  if (
    snapshot.sequences.turn !== 0 ||
    snapshot.sequences.journal !== 0 ||
    snapshot.journal.length !== 0 ||
    snapshot.captain.conversation.kind !== 'unopened'
  ) {
    throw new Error(`${path} must be an initialized turn-zero shell snapshot`);
  }
}

function validateCaptainSessionProjection(
  projection,
  { path, structural },
) {
  exactOptionalKeys(
    projection,
    ['schemaVersion', 'captain', 'players', 'catalog'],
    ['scopedWorkflowId'],
    path,
  );
  const expectedSchema = structural
    ? CAPTAIN_SESSION_STRUCTURAL_PROJECTION_SCHEMA_VERSION
    : CAPTAIN_SESSION_EXECUTION_PROJECTION_SCHEMA_VERSION;
  if (projection.schemaVersion !== expectedSchema) {
    throw new Error(
      `${path}.schemaVersion ${JSON.stringify(projection.schemaVersion)} is not supported (expected ${expectedSchema})`,
    );
  }
  validateProjectedAgent(projection.captain, `${path}.captain`, {
    structural,
  });
  if (!Array.isArray(projection.players)) {
    throw new Error(`${path}.players must be an array`);
  }
  const playerIds = [];
  for (let index = 0; index < projection.players.length; index += 1) {
    const playerPath = `${path}.players[${index}]`;
    const player = requireRecord(projection.players[index], playerPath);
    exactOptionalKeys(
      player,
      structural
        ? ['id', 'adapter']
        : ['id', 'adapter', 'model', 'effort'],
      structural
        ? ['instruction', 'permissions']
        : [
            'instruction',
            'permissions',
            'fastMode',
            'ultracode',
            'subagentModel',
            'subagentEffort',
            'browser',
            'skills',
          ],
      playerPath,
    );
    assertPlayerId(player.id, `${playerPath}.id`);
    validateProjectedAgent(player, playerPath, { structural, hasId: true });
    playerIds.push(player.id);
  }
  if (new Set(playerIds).size !== playerIds.length) {
    throw new Error(`${path}.players contains a duplicate player id`);
  }

  const catalog = requireRecord(projection.catalog, `${path}.catalog`);
  const catalogEntries = Object.entries(catalog);
  if (catalogEntries.length === 0) {
    throw new Error(`${path}.catalog must not be empty`);
  }
  if (Object.hasOwn(projection, 'scopedWorkflowId') &&
      (typeof projection.scopedWorkflowId !== 'string' || !Object.hasOwn(catalog, projection.scopedWorkflowId))) {
    throw new Error(`${path}.scopedWorkflowId must name an enabled catalog member`);
  }
  const commands = new Set();
  for (const [id, rawItem] of catalogEntries) {
    const itemPath = `${path}.catalog.${id}`;
    const item = requireRecord(rawItem, itemPath);
    rejectUnknownOrMissingKeys(
      item,
      [
        'id',
        'from',
        'manifestCommand',
        'command',
        'intent',
        'artifactSchema',
        'requiredRoleIds',
        'concurrentRoleSets',
        'roles',
        'options',
      ],
      itemPath,
    );
    if (requireCanonicalNonblank(item.id, `${itemPath}.id`) !== id) {
      throw new Error(`${itemPath}.id must equal its catalog key`);
    }
    if (id === RESERVED_ID) {
      throw new Error(`${itemPath}.id uses reserved id "captain"`);
    }
    validateCanonicalModuleSpecifier(item.from, `${itemPath}.from`);
    requireCanonicalNonblank(
      item.manifestCommand,
      `${itemPath}.manifestCommand`,
    );
    const command = requireCanonicalNonblank(
      item.command,
      `${itemPath}.command`,
    );
    if (command === RESERVED_ID) {
      throw new Error(`${itemPath}.command uses reserved command "captain"`);
    }
    if (commands.has(command)) {
      throw new Error(`${path}.catalog contains duplicate command ${JSON.stringify(command)}`);
    }
    commands.add(command);
    if (typeof item.intent !== 'string') {
      throw new Error(`${itemPath}.intent must be a string`);
    }
    if (item.artifactSchema !== ARTIFACT_SCHEMA) {
      throw new Error(`${itemPath}.artifactSchema must be ${ARTIFACT_SCHEMA}`);
    }
    const requiredRoleIds = validateRoleIds(
      item.requiredRoleIds,
      `${itemPath}.requiredRoleIds`,
    );
    validateConcurrentRoleSets(
      item.concurrentRoleSets,
      requiredRoleIds,
      `${itemPath}.concurrentRoleSets`,
    );
    const roles = requireRecord(item.roles, `${itemPath}.roles`);
    if (!isDeepStrictEqual(Object.keys(roles), requiredRoleIds)) {
      throw new Error(`${itemPath}.roles must exactly follow requiredRoleIds`);
    }
    for (const roleId of requiredRoleIds) {
      const bindingPath = `${itemPath}.roles.${roleId}`;
      const binding = requireRecord(roles[roleId], bindingPath);
      exactOptionalKeys(
        binding,
        structural
          ? ['playerId']
          : ['playerId', 'model', 'effort'],
        structural ? [] : ['fastMode', 'ultracode', 'subagentModel', 'subagentEffort'],
        bindingPath,
      );
      assertPlayerId(binding.playerId, `${bindingPath}.playerId`);
      if (!structural) {
        validateProjectedFastMode(binding, `${bindingPath}.fastMode`);
        validateProjectedSubagentTuning(binding, bindingPath);
        validateTuningSelection(binding.model, `${bindingPath}.model`);
        const player = projection.players.find(
          (candidate) => candidate.id === binding.playerId,
        );
        if (player === undefined) {
          throw new Error(
            `${bindingPath}.playerId names a player absent from ${path}.players`,
          );
        }
        validateEffortSelection(
          binding.effort,
          player.adapter,
          `${bindingPath}.effort`,
        );
      }
    }
    for (const [setIndex, set] of item.concurrentRoleSets.entries()) {
      const concurrentPlayers = set.map(
        (roleId) => roles[roleId].playerId,
      );
      if (new Set(concurrentPlayers).size !== concurrentPlayers.length) {
        throw new Error(
          `${itemPath}.concurrentRoleSets[${setIndex}] binds one player more than once`,
        );
      }
    }
    requireRecord(item.options, `${itemPath}.options`);
  }
  const referenced = referencedPlayerIds(catalog);
  if (!isDeepStrictEqual(playerIds, referenced)) {
    throw new Error(
      `${path}.players must equal the ordered player ids referenced by catalog roles`,
    );
  }
}

// Absence is the canonical provider default, so the key stays optional and
// the structural projection erases it beside model and effort.
function validateProjectedFastMode(record, path) {
  if (Object.hasOwn(record, 'ultracode') && typeof record.ultracode !== 'boolean') {
    throw new Error(`${path.replace(/fastMode$/, 'ultracode')} must be a boolean`);
  }
  if (
    Object.hasOwn(record, 'fastMode') &&
    typeof record.fastMode !== 'boolean'
  ) {
    throw new Error(`${path} must be a boolean`);
  }
}

// Like fast mode, absence is the canonical provider default (DR-075); the
// subagent model may be the literal `inherit`, and an absent subagent effort
// leaves each subagent's effort to the agent (DR-076).
function validateProjectedSubagentTuning(record, path) {
  for (const field of ['subagentModel', 'subagentEffort']) {
    if (Object.hasOwn(record, field)) {
      requireNonblank(record[field], `${path}.${field}`);
    }
  }
}

function validateProjectedAgent(value, path, { structural, hasId = false }) {
  const agent = requireRecord(value, path);
  if (!structural) {
    validateProjectedFastMode(agent, `${path}.fastMode`);
    if (agent.browser !== undefined && typeof agent.browser !== 'boolean') throw new Error(`${path}.browser must be a boolean`);
    if (agent.skills !== undefined && (!Array.isArray(agent.skills) || agent.skills.some(item => typeof item !== 'string' || item.includes('\0') || !isRecordedAbsolutePath(item)))) throw new Error(`${path}.skills must be an array of absolute skill paths`);
    validateProjectedSubagentTuning(agent, path);
  }
  if (!hasId) {
    exactOptionalKeys(
      agent,
      structural ? ['adapter'] : ['adapter', 'model', 'effort'],
      structural
        ? ['instruction', 'permissions']
        : [
            'instruction',
            'permissions',
            'fastMode',
            'ultracode',
            'subagentModel',
            'subagentEffort',
            'browser',
            'skills',
          ],
      path,
    );
  }
  const adapter = requireCanonicalNonblank(agent.adapter, `${path}.adapter`);
  if (!KNOWN_ADAPTERS.has(adapter)) {
    throw new Error(`${path}.adapter ${JSON.stringify(adapter)} is not supported`);
  }
  if (!structural) {
    validateTuningSelection(agent.model, `${path}.model`);
    validateEffortSelection(agent.effort, adapter, `${path}.effort`);
  }
  if (agent.instruction !== undefined && typeof agent.instruction !== 'string') {
    throw new Error(`${path}.instruction must be a string`);
  }
  if (agent.permissions !== undefined) {
    validatePermissionPolicy(agent.permissions, `${path}.permissions`);
  }
}

function validateTuningSelection(value, path) {
  const selection = requireRecord(value, path);
  if (selection.kind === 'provider-default') {
    rejectUnknownOrMissingKeys(selection, ['kind'], path);
    return;
  }
  if (selection.kind === 'value') {
    rejectUnknownOrMissingKeys(selection, ['kind', 'value'], path);
    requireNonblank(selection.value, `${path}.value`);
    return;
  }
  throw new Error(`${path}.kind is not supported`);
}

function validateEffortSelection(value, adapter, path) {
  validateTuningSelection(value, path);
  if (value.kind !== 'value') return;
  try {
    assertSupportedEffort(adapter, value.value, `${path}.value`);
  } catch (cause) {
    throw new Error(errorMessage(cause));
  }
}

function validatePermissionPolicy(value, path) {
  const permissions = requireRecord(value, path);
  exactOptionalKeys(
    permissions,
    [],
    [
      'mode',
      'fileWrite',
      'shellExecute',
      'networkAccess',
      'writablePaths',
    ],
    path,
  );
  if (
    permissions.mode !== undefined &&
    permissions.mode !== 'auto' &&
    permissions.mode !== 'bypass'
  ) {
    throw new Error(`${path}.mode must be "auto" or "bypass"`);
  }
  for (const key of ['fileWrite', 'shellExecute', 'networkAccess']) {
    if (
      permissions[key] !== undefined &&
      !['allow', 'ask', 'deny'].includes(permissions[key])
    ) {
      throw new Error(`${path}.${key} must be "allow", "ask", or "deny"`);
    }
  }
  if (permissions.writablePaths !== undefined) {
    if (
      !Array.isArray(permissions.writablePaths) ||
      permissions.writablePaths.some(
        (entry) => typeof entry !== 'string' || entry.length === 0,
      )
    ) {
      throw new Error(
        `${path}.writablePaths must be an array of non-empty strings`,
      );
    }
  }
}

function validateRoleIds(value, path) {
  if (
    !Array.isArray(value) ||
    value.some(
      (roleId) => !isCanonicalLocalRoleId(roleId) || roleId === RESERVED_ID,
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error(`${path} must contain distinct canonical local role ids`);
  }
  return value;
}

function validateConcurrentRoleSets(value, requiredRoleIds, path) {
  if (!Array.isArray(value)) {
    throw new Error(`${path} must be an array`);
  }
  const required = new Set(requiredRoleIds);
  const signatures = new Set();
  for (let index = 0; index < value.length; index += 1) {
    const set = value[index];
    if (
      !Array.isArray(set) ||
      set.length < 2 ||
      set.some((roleId) => !required.has(roleId)) ||
      new Set(set).size !== set.length
    ) {
      throw new Error(
        `${path}[${index}] must contain at least two distinct required roles`,
      );
    }
    const signature = JSON.stringify(set);
    if (signatures.has(signature)) {
      throw new Error(`${path} contains duplicate set ${signature}`);
    }
    signatures.add(signature);
  }
}

function referencedPlayerIds(catalog) {
  const seen = new Set();
  const ids = [];
  for (const item of Object.values(catalog)) {
    for (const roleId of item.requiredRoleIds) {
      const playerId = item.roles[roleId].playerId;
      if (!seen.has(playerId)) {
        seen.add(playerId);
        ids.push(playerId);
      }
    }
  }
  return ids;
}

function assertSnapshotMatchesStructure(snapshot, structural) {
  if (!isDeepStrictEqual(snapshot.captain.agent, structural.captain)) {
    throw new Error(
      'Captain session snapshot Captain envelope differs from structuralProjection',
    );
  }
  const structuralPlayers = new Map(
    structural.players.map(({ id, ...agent }) => [id, agent]),
  );
  if (
    !isDeepStrictEqual(
      Object.keys(snapshot.playerSessions),
      [...structuralPlayers.keys()],
    )
  ) {
    throw new Error(
      'Captain session snapshot player ledger differs from structuralProjection roster',
    );
  }
  for (const [playerId, agent] of structuralPlayers) {
    const { resumeToken: _resumeToken, ...savedAgent } =
      snapshot.playerSessions[playerId];
    if (!isDeepStrictEqual(savedAgent, agent)) {
      throw new Error(
        `Captain session snapshot player ${JSON.stringify(playerId)} envelope differs from structuralProjection`,
      );
    }
  }
  if (snapshot.mode !== 'engaged.parked') return;
  for (const frame of snapshot.frames) {
    const item = structural.catalog[frame.playbookId];
    if (item === undefined) {
      throw new Error(
        `Captain session snapshot frame names unknown stored playbook ${JSON.stringify(frame.playbookId)}`,
      );
    }
    const roleBindings = Object.fromEntries(
      item.requiredRoleIds.map((roleId) => [
        roleId,
        item.roles[roleId].playerId,
      ]),
    );
    if (!isDeepStrictEqual(frame.roleBindings, roleBindings)) {
      throw new Error(
        `Captain session snapshot frame ${JSON.stringify(frame.playbookId)} role bindings differ from structuralProjection`,
      );
    }
  }
}

function validateRetainedGenerationUpdates(value) {
  const updates = snapshotJsonValue(
    value,
    'Captain session retained-generation updates',
  );
  if (!Array.isArray(updates)) {
    throw new Error(
      'Captain session retained-generation updates must be an array',
    );
  }
  const roots = new Set();
  for (const [index, value] of updates.entries()) {
    const path = `Captain session retained-generation updates[${index}]`;
    const update = requireRecord(value, path);
    if (update.kind === 'retain') {
      rejectUnknownOrMissingKeys(
        update,
        ['kind', 'rootPlaybookId', 'generation'],
        path,
      );
      requireRecord(update.generation, `${path}.generation`);
    } else if (update.kind === 'clear') {
      rejectUnknownOrMissingKeys(
        update,
        ['kind', 'rootPlaybookId'],
        path,
      );
    } else {
      throw new Error(`${path}.kind must be "retain" or "clear"`);
    }
    const rootPlaybookId = requireCanonicalNonblank(
      update.rootPlaybookId,
      `${path}.rootPlaybookId`,
    );
    if (roots.has(rootPlaybookId)) {
      throw new Error(
        'Captain session retained-generation updates contain a duplicate root playbook id',
      );
    }
    roots.add(rootPlaybookId);
  }
  return updates;
}

function applyRetainedGenerationUpdates(
  retainedGenerations,
  updates,
  structural,
) {
  const next = new Map(Object.entries(retainedGenerations));
  for (const update of updates) {
    if (!Object.hasOwn(structural.catalog, update.rootPlaybookId)) {
      throw new Error(
        `Captain session retained-generation update names unknown stored playbook ${JSON.stringify(update.rootPlaybookId)}`,
      );
    }
    if (update.kind === 'clear') {
      next.delete(update.rootPlaybookId);
    } else {
      next.set(update.rootPlaybookId, update.generation);
    }
  }
  return Object.fromEntries(next);
}

function retainedGenerationsMember(record) {
  return Object.hasOwn(record, 'retainedGenerations')
    ? { retainedGenerations: record.retainedGenerations }
    : {};
}

function sortCaptainSessionRecords(records) {
  return [...records].sort((left, right) => {
    const byUpdated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    if (byUpdated !== 0) return byUpdated;
    if (right.sessionId === left.sessionId) return 0;
    return right.sessionId < left.sessionId ? -1 : 1;
  });
}

function assertFreshAdoptionTarget(record) {
  if (record === undefined) {
    throw new Error('Captain session adoption target does not exist');
  }
  if (Object.keys(record.retainedGenerations ?? {}).length !== 0) {
    throw new Error(
      'Captain session adoption target already retains generations',
    );
  }
  if (record.snapshot.mode !== 'chat') {
    throw new Error(
      'Captain session adoption target must have no live engagement',
    );
  }
  if (record.state !== 'settled') {
    throw new Error(
      'Captain session adoption target must be settled at turn zero',
    );
  }
  assertTurnZeroSnapshot(
    record.snapshot,
    'Captain session adoption target snapshot',
  );
}

function assertAdoptionTransferEnvelope(
  sourceStructural,
  targetStructural,
  retainedGenerations,
) {
  for (const [rootPlaybookId, generation] of Object.entries(
    retainedGenerations,
  )) {
    const sourceRoot = sourceStructural.catalog[rootPlaybookId];
    const targetRoot = targetStructural.catalog[rootPlaybookId];
    if (targetRoot === undefined) {
      throw new Error(
        `Captain session adoption target has no root playbook ${JSON.stringify(rootPlaybookId)}`,
      );
    }
    const rootEnvelope = (item) => ({
      from: item.from,
      manifestCommand: item.manifestCommand,
      options: item.options,
      requiredRoleIds: item.requiredRoleIds,
      concurrentRoleSets: item.concurrentRoleSets,
    });
    if (
      !isDeepStrictEqual(
        rootEnvelope(sourceRoot),
        rootEnvelope(targetRoot),
      )
    ) {
      throw new Error(
        `Captain session adoption target root envelope differs for ${JSON.stringify(rootPlaybookId)}`,
      );
    }
    for (const frame of generation.frames) {
      const sourceFrame = sourceStructural.catalog[frame.playbookId];
      const targetFrame = targetStructural.catalog[frame.playbookId];
      if (targetFrame === undefined) {
        throw new Error(
          `Captain session adoption target has no frame playbook ${JSON.stringify(frame.playbookId)}`,
        );
      }
      if (targetFrame.artifactSchema !== sourceFrame.artifactSchema) {
        throw new Error(
          `Captain session adoption target artifact schema differs for ${JSON.stringify(frame.playbookId)}`,
        );
      }
    }
  }
}

function settledRecordWithRetainedGenerations(
  record,
  retainedGenerations,
  updatedAt,
) {
  if (record.state !== 'settled') {
    throw new Error('Captain session adoption exchange requires settled records');
  }
  return validateCaptainSessionRecord({ ...record, updatedAt, retainedGenerations });
}

function validateRetainedGenerations(value, structural) {
  const retained = requireRecord(
    value,
    'Captain session record retainedGenerations',
  );
  const sessionIds = new Set();
  for (const [rootPlaybookId, value] of Object.entries(retained)) {
    const path =
      `Captain session record retainedGenerations` +
      `[${JSON.stringify(rootPlaybookId)}]`;
    if (!Object.hasOwn(structural.catalog, rootPlaybookId)) {
      throw new Error(
        `Captain session retained generation names unknown stored playbook ${JSON.stringify(rootPlaybookId)}`,
      );
    }
    const generation = requireRecord(value, path);
    exactOptionalKeys(
      generation,
      ['frames'],
      ['rootStateDescription', 'playerResumeTokens'],
      path,
    );
    if (generation.playerResumeTokens !== undefined) {
      const tokens = requireRecord(generation.playerResumeTokens, `${path}.playerResumeTokens`);
      for (const [id, token] of Object.entries(tokens)) {
        if (!structural.players.some(player => player.id === id) || typeof token !== 'string' || !token.length) {
          throw new Error(`${path} contains an invalid player hint`);
        }
      }
    }
    if (generation.rootStateDescription !== undefined) {
      requireNonblank(
        generation.rootStateDescription,
        `${path}.rootStateDescription`,
      );
    }
    if (!Array.isArray(generation.frames) || generation.frames.length === 0) {
      throw new Error(`${path}.frames must be a non-empty array`);
    }
    const frames = generation.frames.map((value, index) =>
      validateRetainedGenerationFrame(
        value,
        index,
        rootPlaybookId,
        structural,
        sessionIds,
        `${path}.frames[${index}]`,
      ),
    );
    validateRetainedGenerationPath(frames, rootPlaybookId, path);
  }
  return retained;
}

function validateRetainedGenerationFrame(
  value,
  index,
  rootPlaybookId,
  structural,
  sessionIds,
  path,
) {
  const frame = requireRecord(value, path);
  exactOptionalKeys(
    frame,
    [
      'playbookId',
      'sessionId',
      'rootSessionId',
      'depth',
      'options',
      'roleBindings',
      'runtime',
    ],
    ['parentSessionId', 'parentCallId', 'request', 'inputs', 'attachments'],
    path,
  );
  if (frame.attachments !== undefined) validateAssetRefs(frame.attachments);
  if (frame.request !== undefined) {
    if (index !== 0) throw new Error(`${path}.request belongs only to the root`);
    requireNonblank(frame.request, `${path}.request`);
  }
  const playbookId = requireCanonicalNonblank(
    frame.playbookId,
    `${path}.playbookId`,
  );
  const catalogItem = structural.catalog[playbookId];
  if (catalogItem === undefined) {
    throw new Error(
      `${path}.playbookId names unknown stored playbook ${JSON.stringify(playbookId)}`,
    );
  }
  if (frame.inputs !== undefined && (index !== 0 || !Array.isArray(frame.inputs) || frame.inputs.some((input) => typeof input !== 'string' || !input.trim()))) throw new Error(`${path}.inputs belongs only to the root and must contain nonempty strings`);
  assertUuid(frame.sessionId, `${path}.sessionId`);
  assertUuid(frame.rootSessionId, `${path}.rootSessionId`);
  if (sessionIds.has(frame.sessionId)) {
    throw new Error(
      'Captain session retained generation frame session ids must be unique',
    );
  }
  sessionIds.add(frame.sessionId);
  if (!Number.isSafeInteger(frame.depth) || frame.depth !== index) {
    throw new Error(`${path}.depth must equal its root-to-leaf index`);
  }
  if (frame.parentSessionId !== undefined) {
    assertUuid(frame.parentSessionId, `${path}.parentSessionId`);
  }
  if (frame.parentCallId !== undefined) {
    requireNonblank(frame.parentCallId, `${path}.parentCallId`);
  }
  const roleBindings = requireRecord(
    frame.roleBindings,
    `${path}.roleBindings`,
  );
  rejectUnknownOrMissingKeys(
    roleBindings,
    catalogItem.requiredRoleIds,
    `${path}.roleBindings`,
  );
  for (const roleId of catalogItem.requiredRoleIds) {
    assertPlayerId(roleBindings[roleId], `${path}.roleBindings.${roleId}`);
  }
  let runtime;
  try {
    runtime = assertPlaybookRuntimeSnapshot(frame.runtime, playbookId, {
      allowSuspendedCall: true,
    });
  } catch (cause) {
    throw new Error(`${path}.runtime is invalid: ${errorMessage(cause)}`, {
      cause,
    });
  }
  if (
    runtime.state.status !== 'active' ||
    !runtime.state.quiescent ||
    runtime.state.stateId === undefined
  ) {
    throw new Error(
      `${path}.runtime must capture one active quiescent pre-terminal state`,
    );
  }
  for (const roleId of Object.keys(runtime.roleResumeTokens)) {
    if (!Object.hasOwn(roleBindings, roleId)) {
      throw new Error(
        `${path}.runtime role token names an unbound role ${JSON.stringify(roleId)}`,
      );
    }
  }
  for (const question of runtime.pendingBossQuestions) {
    if (
      question.asker.kind === 'role' &&
      !Object.hasOwn(roleBindings, question.asker.roleId)
    ) {
      throw new Error(
        `${path}.runtime pending question names an unbound role ${JSON.stringify(question.asker.roleId)}`,
      );
    }
  }
  if (index === 0 && playbookId !== rootPlaybookId) {
    throw new Error(
      `${path}.playbookId must equal retained root ${JSON.stringify(rootPlaybookId)}`,
    );
  }
  return {
    ...frame,
    playbookId,
    runtime,
  };
}

function validateRetainedGenerationPath(frames, rootPlaybookId, path) {
  const rootSessionId = frames[0].sessionId;
  const playbookIds = new Set();
  for (const [index, frame] of frames.entries()) {
    if (playbookIds.has(frame.playbookId)) {
      throw new Error(`${path}.frames must not contain a playbook cycle`);
    }
    playbookIds.add(frame.playbookId);
    if (frame.rootSessionId !== rootSessionId) {
      throw new Error(
        `${path}.frames[${index}].rootSessionId must equal the root session id`,
      );
    }
    if (index === 0) {
      if (
        frame.sessionId !== frame.rootSessionId ||
        frame.parentSessionId !== undefined ||
        frame.parentCallId !== undefined
      ) {
        throw new Error(
          `${path}.frames[0] has child-only or inconsistent root identity`,
        );
      }
      continue;
    }
    const parent = frames[index - 1];
    const suspendedCall = parent.runtime.suspendedCall;
    if (
      frame.parentSessionId !== parent.sessionId ||
      frame.parentCallId === undefined
    ) {
      throw new Error(
        `${path}.frames[${index}] does not identify its immediate parent`,
      );
    }
    if (
      suspendedCall === undefined ||
      suspendedCall.callId !== frame.parentCallId ||
      suspendedCall.playbookId !== frame.playbookId ||
      suspendedCall.childSessionId !== frame.sessionId
    ) {
      throw new Error(
        `${path}.frames[${index - 1}] suspended call does not match its child edge`,
      );
    }
  }
  const leaf = frames.at(-1).runtime;
  if (
    leaf.suspendedCall !== undefined ||
    !leaf.state.tags.includes('playbook.parked')
  ) {
    throw new Error(
      `Captain session retained generation ${JSON.stringify(rootPlaybookId)} leaf must be parked without a suspended child call`,
    );
  }
}

function validateLeaseOwner(value) {
  const owner = requireRecord(
    snapshotJsonValue(value, 'Captain session lease owner'),
    'Captain session lease owner',
  );
  rejectUnknownOrMissingKeys(
    owner,
    LEASE_OWNER_KEYS,
    'Captain session lease owner',
  );
  if (owner.schemaVersion !== LEASE_SCHEMA_VERSION) {
    throw new Error('Captain session lease schema is not supported');
  }
  if (owner.kind !== LEASE_KIND) {
    throw new Error('Captain session lease kind is not supported');
  }
  assertSessionId(owner.sessionId);
  assertUuid(owner.ownerToken, 'Captain session lease owner token');
  if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) {
    throw new Error('Captain session lease pid must be a positive integer');
  }
  if (typeof owner.hostname !== 'string' || owner.hostname.trim().length === 0) {
    throw new Error('Captain session lease hostname must be a non-empty string');
  }
  canonicalTimestamp(owner.acquiredAt, 'lease acquiredAt');
  return owner;
}

async function requireUncertainRecord(record, attemptId) {
  if (record === undefined) throw new Error('Captain session does not exist');
  if (record.state !== 'uncertain') {
    throw new Error('Captain session has no uncertain turn');
  }
  if (
    attemptId !== undefined &&
    record.uncertain.attemptId !== attemptId
  ) {
    throw new Error('Captain session uncertain attempt id changed');
  }
  return record;
}

function assertAcceptedInput(value, attachments) {
  if (attachments !== undefined) validateAssetRefs(attachments);
  if (typeof value !== 'string' || (value.trim().length === 0 && !attachments?.length)) {
    throw new Error('Captain session input must be a non-empty string');
  }
}

function assertSessionId(value) {
  assertUuid(value, 'Captain session id');
}

function assertPlayerId(value, path) {
  if (
    typeof value !== 'string' ||
    !PLAYER_ID_PATTERN.test(value) ||
    value === RESERVED_ID
  ) {
    throw new Error(
      `${path} must be a non-reserved player id matching ${PLAYER_ID_PATTERN.source}`,
    );
  }
}

function assertUuid(value, path) {
  if (typeof value !== 'string' || !SESSION_ID_PATTERN.test(value)) {
    throw new Error(`${path} must be a UUID`);
  }
}

function requireRecord(value, path) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} must be an object`);
  }
  return value;
}

function rejectUnknownOrMissingKeys(value, expected, path) {
  const actual = Object.keys(value);
  const expectedSet = new Set(expected);
  const unknown = actual.find((key) => !expectedSet.has(key));
  if (unknown !== undefined) {
    throw new Error(`${path} has unknown field ${JSON.stringify(unknown)}`);
  }
  const missing = expected.find((key) => !Object.hasOwn(value, key));
  if (missing !== undefined) {
    throw new Error(`${path} is missing field ${JSON.stringify(missing)}`);
  }
}

function exactOptionalKeys(value, required, optional, path) {
  rejectUnknownOrMissingKeys(
    value,
    [
      ...required,
      ...optional.filter((key) => Object.hasOwn(value, key)),
    ],
    path,
  );
}

function requireNonblank(value, path) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${path} must be a nonblank string`);
  }
  return value;
}

function requireCanonicalNonblank(value, path) {
  const text = requireNonblank(value, path);
  if (text !== text.trim()) {
    throw new Error(`${path} must be in canonical trimmed form`);
  }
  return text;
}

function validateCanonicalModuleSpecifier(value, path) {
  const specifier = requireCanonicalNonblank(value, path);
  if (
    isAbsolute(specifier) ||
    /^(?:\.{1,2}(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/])/.test(specifier)
  ) {
    throw new Error(`${path} must be a canonical module specifier`);
  }
  if (!specifier.startsWith('file:')) return specifier;
  let canonical;
  try {
    canonical = pathToFileURL(fileURLToPath(specifier)).href;
  } catch {
    throw new Error(`${path} must be a canonical file URL`);
  }
  if (canonical !== specifier) {
    throw new Error(`${path} must be a canonical file URL`);
  }
  return specifier;
}

function canonicalTimestamp(value, field) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    throw new Error(`Captain session record ${field} must be an ISO timestamp`);
  }
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || new Date(millis).toISOString() !== value) {
    throw new Error(
      `Captain session record ${field} must be a canonical ISO timestamp`,
    );
  }
  return value;
}

function timestampFrom(value, field) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new Error(`${field} generator returned an invalid date`);
  }
  return date.toISOString();
}

function nextTimestamp(value, previous) {
  const candidate = timestampFrom(value, 'session timestamp');
  if (Date.parse(candidate) > Date.parse(previous)) return candidate;
  return new Date(Date.parse(previous) + 1).toISOString();
}

function isPrivateFileChange(cause) {
  return cause?.privateFileChanged === true || cause?.cause?.privateFileChanged === true;
}

function privateFileChanged(label, boundary) {
  return Object.assign(new Error(`${label} changed during ${boundary}`), { privateFileChanged: true });
}

async function readPrivateRegularFile(path, mode, fs, label, raw = false) {
  const before = await assertPrivateRegularPath(path, mode, fs, label);
  const handle = await fs.open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new Error(`${label} path is not a regular file`);
    }
    // DR-111: the path check above admitted this entry, the one owner and
    // descriptor read on Windows; the opened handle need only be that entry.
    if (process.platform !== 'win32' && !privatePermissions(stat, mode, path)) {
      throw new Error(`${label} permissions must be ${octal(mode)}`);
    }
    if (!sameFileIdentity(before, stat)) throw privateFileChanged(label, 'open');
    const bytes = await handle.readFile();
    const after = await handle.stat();
    const current = await fs.lstat(path);
    if (current.isSymbolicLink() || !current.isFile()) throw privateFileChanged(label, 'read');
    if (label === 'record' && current.nlink !== 1) throw privateFileChanged(label, 'read');
    if (process.platform !== 'win32' && !privatePermissions(current, mode, path)) {
      throw new Error(`${label} permissions must be ${octal(mode)}`);
    }
    if (!sameFileIdentity(after, current) || after.size !== stat.size) throw privateFileChanged(label, 'read');
    return raw ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    await handle.close();
  }
}

async function assertPrivateRegularPath(path, mode, fs, label) {
  const stat = await fs.lstat(path);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`${label} path is not a real regular file`);
  }
  // A path stat that races a replacement can report the file just unlinked.
  // No name links it, so it is a change to read again, never an extra link.
  if (label === 'record' && stat.nlink === 0) throw privateFileChanged(label, 'stat');
  if (label === 'record' && (stat.nlink !== 1 || (process.getuid !== undefined && stat.uid !== process.getuid()))) {
    throw new Error('session manifest must be a current-owner, single-link regular file');
  }
  if (!privatePermissions(stat, mode, path)) {
    throw new Error(`${label} permissions must be ${octal(mode)}`);
  }
  return stat;
}

function octal(mode) {
  return `0${mode.toString(8)}`;
}

async function assertPathMissing(path, fs, message) {
  try {
    await fs.lstat(path);
  } catch (cause) {
    if (cause?.code === 'ENOENT') return;
    throw cause;
  }
  throw new Error(message);
}


async function ensurePrivateDirectory(path, fs, mayCreate = () => true) {
  try {
    await assertPrivateDirectory(path, fs);
    return;
  } catch (cause) {
    if (cause?.code !== 'ENOENT') throw cause;
  }

  const missing = [];
  let cursor = path;
  for (;;) {
    try {
      await assertDirectoryNotLink(cursor, fs);
      break;
    } catch (cause) {
      if (cause?.code !== 'ENOENT') throw cause;
      missing.push(cursor);
      const parent = dirname(cursor);
      if (parent === cursor) throw cause;
      cursor = parent;
    }
  }
  // Refuse before creating anything, so a forbidden ancestor is never
  // recreated beneath a permitted descendant (session-storage-11).
  const forbidden = missing.find((directory) => !mayCreate(directory));
  if (forbidden !== undefined) {
    throw Object.assign(
      new Error(`Captain session store directory ${JSON.stringify(forbidden)} is missing and this store may not create it`),
      { code: 'ENOENT' },
    );
  }
  for (const directory of missing.reverse()) {
    let created = false;
    try {
      await mkdirPrivate(directory, fs);
      created = true;
    } catch (cause) {
      if (cause?.code !== 'EEXIST') throw cause;
    }
    const stat = await assertDirectoryNotLink(directory, fs);
    if (created) {
      await fs.chmod(directory, 0o700);
      await syncDirectory(dirname(directory), fs);
    } else if (
      directory === path &&
      !privatePermissions(stat, 0o700, path)
    ) {
      throw new Error('Captain session store directory permissions must be 0700');
    }
  }
  await assertPrivateDirectory(path, fs);
}

// Releases every acquired lease in order. Without an earlier failure the
// last release error propagates, as nested try/finally releases would; a
// release error never hides the failure that preceded it.
async function releaseInOrder(leases, failure, message) {
  const errors = [];
  for (const lease of leases) {
    try {
      await lease?.release();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 0) return;
  if (failure === undefined) throw errors.at(-1);
  throw new AggregateError([failure.cause, ...errors], message);
}

function isPathOrAncestor(directory, path) {
  const fromDirectory = relative(directory, path);
  return fromDirectory === '' || (
    fromDirectory !== '..' &&
    !fromDirectory.startsWith(`..${sep}`) &&
    !isAbsolute(fromDirectory)
  );
}

async function assertPrivateDirectory(path, fs) {
  const stat = await assertDirectoryNotLink(path, fs);
  if (!privatePermissions(stat, 0o700, path)) {
    throw new Error('Captain session store directory permissions must be 0700');
  }
}

async function assertDirectoryNotLink(path, fs) {
  const stat = await fs.lstat(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error('Captain session store path is not a real directory');
  }
  return stat;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// Opening is the only permission preparation boundary. Strict readers never
// change modes, and verified handles ensure tightening cannot follow links.
async function prepareSessionPermissions(sessionsDir, fs, selectedSessionId, includeEarlier = false) {
  const skipped = new Map();
  let initial;
  try { initial = await fs.lstat(sessionsDir); }
  catch (cause) { if (cause?.code === 'ENOENT') return skipped; throw cause; }
  // The one verified tighten-only rule, shared with the machine identity
  // (session-storage-1, playbook-cli-97).
  const tighten = (path, before, directory) => tightenPrivateEntry(path, before, directory, fs, 'session permission preparation');
  await tighten(sessionsDir, initial, true);
  const names = await fs.readdir(sessionsDir);
  const selected = (id) => SESSION_ID_PATTERN.test(id) && (selectedSessionId === undefined || id === selectedSessionId);
  for (const name of names) {
    const id = name.slice(0, -5);
    if (!name.endsWith('.json') || !selected(id)) continue;
    const path = join(sessionsDir, name);
    const before = await fs.lstat(path);
    // A fresh manifest is published via link. Only its own exact temporary
    // name can explain the second link left by an interrupted publication.
    let temporary;
    if (before.nlink === 2 && before.isFile() && !before.isSymbolicLink()) {
      for (const candidate of names) {
        const [empty, owner, pid, nonce, suffix, extra] = candidate.split('.');
        if (empty !== '' || owner !== id || !/^[1-9][0-9]*$/.test(pid) || !SESSION_ID_PATTERN.test(nonce) || suffix !== 'tmp' || extra !== undefined) continue;
        const otherPath = join(sessionsDir, candidate);
        let other;
        try { other = await fs.lstat(otherPath); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        if (!other.isSymbolicLink() && other.isFile() && sameFileIdentity(before, other)) { temporary = otherPath; break; }
      }
    }
    const links = temporary === undefined ? 1 : 2;
    const admitted = before.nlink === links ? before : await fs.lstat(path);
    if (!sameFileIdentity(before, admitted)) throw privateFileChanged('session manifest', 'preparation');
    verifyPrivateEntry(admitted, false, 'session manifest preparation', undefined, path, links);
    if (!includeEarlier) {
      // Read only the format before deciding whether this runtime may change
      // the root's permissions or prepare any of the session's other files.
      const handle = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const opened = await handle.stat();
        if (!sameFileIdentity(before, opened) || (opened.nlink !== links && !(temporary && opened.nlink === 1))) throw privateFileChanged('session manifest', 'preparation');
        const bytes = await handle.readFile();
        const current = await fs.lstat(path);
        if (!sameFileIdentity(current, opened) || current.size !== opened.size) throw privateFileChanged('session manifest', 'preparation');
        let version;
        try { version = JSON.parse(bytes)?.schemaVersion; } catch { /* An invalid root is also outside schema 9. */ }
        if (version !== SESSION_STORAGE_VERSION) { skipped.set(id, version); continue; }
      } finally { await handle.close(); }
    }
    if (temporary !== undefined) {
      const current = await fs.lstat(path);
      if (!sameFileIdentity(current, before)) throw privateFileChanged('session manifest', 'temporary cleanup');
      if (current.nlink === 2) {
        try {
          const other = await fs.lstat(temporary);
          if (!sameFileIdentity(current, other) || other.isSymbolicLink()) throw privateFileChanged('session manifest', 'temporary cleanup');
          await fs.unlink(temporary);
          await syncDirectory(sessionsDir, fs);
        } catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
      }
    }
    if (temporary !== undefined || includeEarlier || needsTightening(admitted, false)) await tighten(path, await fs.lstat(path), false);
  }
  for (const name of names) {
    const id = name.slice(0, -'.hints.json'.length);
    if (!name.endsWith('.hints.json') || !selected(id) || skipped.has(id)) continue;
    const path = join(sessionsDir, name);
    await tighten(path, await fs.lstat(path), false);
  }
  return skipped;
}

// Only our typed reference locations participate; opaque tool/text data is history.
function assertAssetInventory(manifest, entries) {
  const declared = new Map((manifest.assets?.entries ?? []).map((reference) => [reference.assetId, reference]));
  const check = (reference) => {
    const valid = validateAssetRef(reference);
    if (declared.get(valid.assetId)?.byteLength !== valid.byteLength) throw new Error(`session asset reference is absent from its checkpoint inventory: ${valid.assetId}`);
  };
  const checkRefs = (references) => { for (const reference of references ?? []) check(reference); };
  const snapshot = (value) => {
    if (!value) return;
    checkRefs(value.pendingAttachments);
    for (const frame of value.frames ?? []) checkRefs(frame.attachments);
    for (const item of value.journal ?? []) if (item.kind === 'boss' && typeof item.payload === 'object' && item.payload !== null) checkRefs(item.payload.attachments);
  };
  snapshot(manifest.snapshot); snapshot(manifest.uncertain?.progress?.snapshot);
  checkRefs(manifest.uncertain?.attachments);
  for (const generation of Object.values(manifest.retainedGenerations ?? {})) for (const frame of generation.frames ?? []) checkRefs(frame.attachments);
  for (const { record } of entries) {
    if (record.type === 'turn_started') checkRefs(record.turn?.attachments);
    else if (record.type === 'playbook_evidence') check(record.asset);
    else if (record.type === 'player_event' || record.type === 'captain_event') {
      const event = record.event;
      if (event?.type === 'media' && event.payload?.source?.type === 'uri') {
        const id = parseAssetUri(event.payload.source.uri);
        if (id && !declared.has(id)) throw new Error(`session media asset is absent from its checkpoint inventory: ${id}`);
      } else if (event?.type === 'tool_result' && event.payload?.output?.type === 'asset_reference') check(event.payload.output.asset);
    }
  }
}

// The live store and offline conversion verify the same recovery inputs before use.
export async function validateSessionHistory({ sessionId, manifest, history, context = {}, openAsset }) {
  const reasons = [];
  let integrityValid = !history.missing && !history.incomplete;
  if (history.missing) reasons.push('session replay file is missing');
  if (history.pendingTail) reasons.push('session replay has an unfinished final record');
  // DR-111: the manifest binds its prefix segment by segment.
  if (!history.bound.ok) { integrityValid = false; reasons.push(`session replay log differs from its manifest: ${history.bound.reason}`); }
  if (manifest.schemaVersion !== SESSION_MANIFEST_VERSION) reasons.push(`unsupported session schema ${manifest.schemaVersion}`);
  else {
    if (history.bound.ok && history.bound.lines !== manifest.replay.seq) { integrityValid = false; reasons.push('session replay log binding differs from its checkpoint sequence'); }
    if (history.entries.some(({ record }) => !isDeepStrictEqual(record, sanitizeReplayRecord(record)))) {
      integrityValid = false;
      reasons.push('session replay contains provider continuation fields');
    }
    try { assertAssetInventory(manifest, history.entries.filter(({ seq }) => seq <= manifest.replay.seq)); }
    catch (cause) { integrityValid = false; reasons.push(errorMessage(cause)); }
    for (const reference of manifest.assets?.entries ?? []) {
      try { const reader = await openAsset(reference); await reader.close(); }
      catch (cause) { integrityValid = false; reasons.push(`session asset is unavailable: ${errorMessage(cause)}`); }
    }
    if (manifest.state === 'history-only') reasons.push(manifest.reason);
    if (manifest.replay.incomplete || history.incomplete) reasons.push('session replay is incomplete');
    if (history.digests[manifest.replay.seq] !== manifest.replay.sha256) { integrityValid = false; reasons.push('session replay checkpoint digest does not match'); }
    // Only a continued session needs the context its checkpoint names.
    if (manifest.state !== 'history-only') {
      const contextRecord = history.entries.find((entry) => entry.seq === manifest.contextSeq)?.record;
      try {
        const supported = validateSessionContext(contextRecord);
        const execution = manifest.state === 'uncertain'
          ? manifest.uncertain.attemptedExecutionProjection : manifest.lastAppliedExecutionProjection;
        if (!isDeepStrictEqual(supported.configuration, execution) || supported.captainId !== manifest.snapshot.captain.sessionId) { integrityValid = false; reasons.push('required session context differs from checkpoint recovery'); }
      } catch { reasons.push('required session context is absent or unsupported'); }
    }
    if (!isAbsolute(manifest.cwd) || resolve(manifest.cwd) !== manifest.cwd) reasons.push('recorded working directory is not native; checkpoint relocation is unsupported');
    if (context.cwd !== undefined && context.cwd !== manifest.cwd) reasons.push('recorded working directory differs; checkpoint relocation is unsupported');
    if (context.executionProjection !== undefined && manifest.state !== 'history-only') {
      try { assertCaptainSessionExecutionCompatible(manifest.structuralProjection, context.executionProjection); }
      catch (cause) { reasons.push(errorMessage(cause)); }
    }
  }
  return Object.freeze({ sessionId, integrityValid, resumable: integrityValid && reasons.length === 0, reasons: Object.freeze(reasons), manifest, history });
}

export function parseSessionHistory(bytes, afterSeq = 0) {
  const entries = [], digests = [EMPTY_REPLAY_SHA256];
  const hash = createHash('sha256');
  let offset = 0, seq = 0, damage;
  while (offset < bytes.length) {
    const newline = bytes.indexOf(10, offset);
    if (newline < 0) break;
    let entry;
    try { entry = parseReplayEnvelope(bytes.subarray(offset, newline), seq + 1); }
    catch (cause) { damage = { seq: seq + 1, offset, reason: errorMessage(cause) }; break; }
    hash.update(bytes.subarray(offset, newline + 1));
    seq += 1; digests.push(hash.copy().digest('hex'));
    if (seq > afterSeq) entries.push(entry);
    offset = newline + 1;
  }
  return Object.freeze({ entries: Object.freeze(entries), lastReadableSeq: seq, incomplete: damage !== undefined, ...(damage ? { damage } : {}), pendingTail: damage === undefined && offset < bytes.length, digests: Object.freeze(digests), completeBytes: offset });
}

async function writePrivateJson(path, value, fs) {
  return writePrivateBytes(path, Buffer.from(`${JSON.stringify(value)}\n`, 'utf8'), fs);
}

async function writePrivateBytes(path, bytes, fs) {
  const directory = dirname(path);
  await assertPrivateDirectory(directory, fs);
  try { await assertPrivateRegularPath(path, 0o600, fs, 'session data'); }
  catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.chmod(0o600);
    await handle.writeFile(bytes);
    await handle.sync(); await handle.close(); handle = undefined;
    await fs.rename(temporary, path);
    await syncDirectory(directory, fs);
  } finally {
    await handle?.close();
    try { await fs.unlink(temporary); } catch (cause) { if (cause?.code !== 'ENOENT') throw cause; }
  }
}

/** One shared decision for discard controls and durable rollback. */
export function isUncertainTurnDiscardable(record) {
  return record?.state === 'uncertain' &&
    (record.uncertain.progress?.steps.length ?? 0) === 0;
}
