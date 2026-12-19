// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type {
  PlaybookDeliveryRecord,
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
  PlaybookEffectLogicalOperation,
  PlaybookRepositoryReceipt,
} from '../../../src/runtime.js';

interface DeliveryCommit {
  readonly oid: string;
  readonly standing: 'made' | 'gained' | 'already-at';
  readonly branch?: string;
}

export interface DeliveryProjection {
  readonly rootSessionId: string;
  readonly command: string;
  readonly complete: boolean;
  readonly milestones: PlaybookDeliveryRecord['milestones'];
  readonly commits: readonly DeliveryCommit[];
}

/**
 * DR-115 §2: the piece of evidence a fact is read from, named under its own
 * kind — a boundary's complete receipts, a logical operation's complete
 * `logicalReceipt`, or a boundary's `namedCommit`.
 */
export interface LedgerFactEvidence {
  readonly kind: 'boundaries' | 'operations' | 'named';
  readonly id: string;
}

/** One fact the effect ledger proves (CAPTAIN-83, CAPTAIN-65). */
export interface LedgerFact {
  readonly evidence: LedgerFactEvidence;
  readonly kind: 'commit' | 'carried';
  /** The deterministic Boss-visible line the reply carries (DR-090 §5). */
  readonly line: string;
  /** The sentence a settlement fact or a shell-composed reply lists. */
  readonly statement: string;
  /** The commits a commit fact lists, oldest first, where it lists any. */
  readonly commits?: readonly string[];
}

/** At most this many commits or paths are listed per list. */
export const LEDGER_FACT_LIST_LIMIT = 24;

const MARK_DONE = '✓';
const MARK_GAINED = '~';
const MARK_TO = '⟶';
const MARK_BRANCH = '⎇';
const MARK_SEP = '·';

/** A statement's list: at most 24, then `… and <k> more`. */
function statementList(items: readonly string[]): string {
  const printed = items.slice(0, LEDGER_FACT_LIST_LIMIT);
  const omitted = items.length - printed.length;
  return omitted > 0
    ? `${printed.join(', ')}, … and ${omitted} more`
    : printed.join(', ');
}

/** A line's list: at most 24 joined by ` · `, then `+<k>`. */
function lineList(items: readonly string[]): string {
  const separator = ` ${MARK_SEP} `;
  const printed = items.slice(0, LEDGER_FACT_LIST_LIMIT);
  const omitted = items.length - printed.length;
  return omitted > 0
    ? `${printed.join(separator)}${separator}+${omitted}`
    : printed.join(separator);
}

function provesCommits(receipt: PlaybookRepositoryReceipt | undefined): boolean {
  return (
    receipt?.classification === 'one-descendant-commit' &&
    receipt.commitOid !== undefined
  );
}

/** Every new commit a receipt lists, oldest first. */
function listedCommits(receipt: PlaybookRepositoryReceipt | undefined): readonly string[] {
  if (!provesCommits(receipt)) return [];
  return receipt!.commits ?? [receipt!.commitOid!];
}

function commitFact(
  evidence: LedgerFactEvidence,
  commits: readonly string[],
  branch: string | undefined,
  checked: boolean,
): LedgerFact {
  const on = branch === undefined ? '' : ` on branch ${branch}`;
  const shownBranch = branch === undefined ? '' : ` ${MARK_BRANCH} ${branch}`;
  const one = commits.length === 1 ? commits[0] : undefined;
  const statement = checked
    ? one !== undefined
      ? `The step made one new commit, ${one}${branch === undefined ? '' : `,${on}`}.`
      : `The step made ${commits.length} new commits${on}, oldest first: ${statementList(commits)}.`
    : one !== undefined
      ? `The repository gained one new commit, ${one}${on}, after the step started; its record does not show who made it.`
      : `The repository gained ${commits.length} new commits${on} after the step started, oldest first: ${statementList(commits)}; its record does not show who made them.`;
  return {
    evidence,
    kind: 'commit',
    line: `${checked ? MARK_DONE : MARK_GAINED} ${lineList(commits)}${shownBranch}`,
    statement,
    commits,
  };
}

/** A commit fact's line listing only the latest `count` of its commits, `count` within the list limit. */
export function latestCommitsLine(fact: LedgerFact, count: number): string {
  const commits = fact.commits;
  if (commits === undefined || count >= commits.length) return fact.line;
  const listed = lineList(commits);
  const at = fact.line.indexOf(listed);
  return `${fact.line.slice(0, at)}${lineList(commits.slice(-count))}${fact.line.slice(at + listed.length)}`;
}

function carriedFact(
  evidence: LedgerFactEvidence,
  receipt: PlaybookRepositoryReceipt,
  absorbed: readonly string[],
  altered: readonly string[],
): LedgerFact {
  const commits = listedCommits(receipt);
  const subject =
    commits.length === 1
      ? `The commit ${commits[0]} carried`
      : `The commits from ${commits[0]} to ${commits.at(-1)} carried`;
  const lists = [
    ...(absorbed.length === 0 ? [] : [`absorbed as found ${statementList(absorbed)}`]),
    ...(altered.length === 0 ? [] : [`altered before committing ${statementList(altered)}`]),
  ];
  const statement = `${subject} changes the player did not make, which were uncommitted in the worktree before ${
    commits.length === 1 ? 'it' : 'them'
  }: ${lists.join('; ')}.`;
  return { evidence, kind: 'carried', line: statement, statement };
}

/** Per logical operation, what its boundaries have named so far. */
interface OperationNames {
  readonly commits: Set<string>;
  readonly paths: Set<string>;
}

/**
 * The carried-change fact of `receipt`, naming only paths `names` does not,
 * and recording those it names; none where it proves no carried path.
 */
function readCarried(
  evidence: LedgerFactEvidence,
  receipt: PlaybookRepositoryReceipt | undefined,
  names: OperationNames | undefined,
): LedgerFact | undefined {
  if (!provesCommits(receipt) || receipt!.preExisting === undefined) return undefined;
  const fresh = (paths: readonly string[]) =>
    names === undefined ? paths : paths.filter((path) => !names.paths.has(path));
  const absorbed = fresh(receipt!.preExisting.absorbed);
  const altered = fresh(receipt!.preExisting.altered);
  for (const path of [...absorbed, ...altered]) names?.paths.add(path);
  if (absorbed.length === 0 && altered.length === 0) return undefined;
  return carriedFact(evidence, receipt!, absorbed, altered);
}

/**
 * DR-115: every fact the effect ledger proves, in boundary order — a
 * boundary's commit fact, its named-commit fact, then its carried-change
 * fact, a logical operation's own following those of its last boundary. The
 * reading is pure: the same ledger yields the same facts under the same
 * evidence identities in any process, before and after a restore.
 *
 * `unplaced` names boundaries a reader cannot place in one run
 * (troubleshooting-2). Such a boundary states nothing, and neither does what
 * a call's exchanges prove together while one of them is unplaced — a later
 * boundary's `callReceipt` and the operation's own receipt; each other
 * boundary still states what its own receipt proves.
 */
export function readLedgerFacts(
  ledger: PlaybookEffectLedger,
  unplaced: ReadonlySet<string> = new Set(),
): readonly LedgerFact[] {
  const facts: LedgerFact[] = [];
  visitLedgerFacts(ledger, (id) => unplaced.has(id), (fact) => facts.push(fact));
  return facts;
}

function visitLedgerFacts(
  ledger: PlaybookEffectLedger,
  unplaced: (id: string) => boolean,
  addFact: (fact: LedgerFact, standing?: DeliveryCommit['standing'], branch?: string) => void,
): void {
  const boundaryById = new Map<string, PlaybookEffectBoundary>(
    ledger.boundaries.map((boundary) => [boundary.boundaryId, boundary]),
  );
  const operationById = new Map<string, PlaybookEffectLogicalOperation>(
    ledger.logicalOperations.map((operation) => [operation.operationId, operation]),
  );
  const namesByOperation = new Map<string, OperationNames>();
  const ordered = [...ledger.boundaries].sort((a, b) => a.sequence - b.sequence);
  for (const boundary of ordered) {
    const receipt = boundary.physicalReceipt;
    if (receipt === undefined || unplaced(boundary.boundaryId)) continue;
    const operation =
      boundary.logicalOperationId === undefined
        ? undefined
        : operationById.get(boundary.logicalOperationId);
    const position = operation?.boundaryIds.indexOf(boundary.boundaryId) ?? -1;
    const later = operation !== undefined && position > 0;
    let names: OperationNames | undefined;
    if (operation !== undefined) {
      names = namesByOperation.get(operation.operationId) ?? {
        commits: new Set<string>(),
        paths: new Set<string>(),
      };
      namesByOperation.set(operation.operationId, names);
    }
    const evidence: LedgerFactEvidence = { kind: 'boundaries', id: boundary.boundaryId };
    const earlier = operation?.boundaryIds.slice(0, Math.max(position, 0)) ?? [];
    const earlierUnplaced = earlier.some(unplaced);
    // CAPTAIN-83, CAPTAIN-65: a later boundary's `callReceipt` is read only
    // where it passed its repository check or its own receipt proves commits.
    const callReceipt =
      later &&
      !earlierUnplaced &&
      (boundary.check === 'passed' || provesCommits(receipt))
        ? boundary.callReceipt
        : undefined;
    const listed = [...listedCommits(callReceipt)];
    for (const commit of listedCommits(receipt)) {
      if (!listed.includes(commit)) listed.push(commit);
    }
    const commits = listed.filter((commit) => !names?.commits.has(commit));
    for (const commit of commits) names?.commits.add(commit);
    const branch = boundary.after?.branch;
    if (commits.length > 0) {
      const checked =
        boundary.check !== undefined &&
        earlier.every((id) => boundaryById.get(id)?.check !== undefined);
      addFact(commitFact(evidence, commits, branch, checked), checked ? 'made' : 'gained', branch);
    } else if (
      boundary.check === 'passed' &&
      boundary.after !== undefined &&
      boundary.after.head !== boundary.baseline.head &&
      !provesCommits(receipt) &&
      !provesCommits(callReceipt)
    ) {
      // HEAD moved and no receipt read here proves its commits: only the
      // movement is stated, and work left uncommitted only where the
      // boundary's after observation holds any. It lists no commit.
      const shownBranch = branch === undefined ? '' : ` ${MARK_BRANCH} ${branch}`;
      const on = branch === undefined ? '' : ` on branch ${branch}`;
      const left =
        Object.keys(boundary.after.projection ?? {}).length > 0
          ? ' and left changes uncommitted'
          : '';
      addFact({
        evidence,
        kind: 'commit',
        line: `${MARK_DONE} ${boundary.baseline.head} ${MARK_TO} ${boundary.after.head}${shownBranch}`,
        statement: `The step moved HEAD from ${boundary.baseline.head} to ${boundary.after.head}${on}${left}.`,
      });
    }
    if (boundary.namedCommit !== undefined) {
      const head = boundary.namedCommit;
      const on = branch === undefined ? '' : ` on branch ${branch}`;
      addFact({
        evidence: { kind: 'named', id: boundary.boundaryId },
        kind: 'commit',
        line: `${MARK_DONE} = ${head}${branch === undefined ? '' : ` ${MARK_BRANCH} ${branch}`}`,
        statement: `The step made no new commit; it named ${head}, already at HEAD${on}, as its work.`,
        commits: [head],
      }, 'already-at', branch);
    }
    const carriedReceipt =
      operation === undefined || position === 0 ? receipt : callReceipt;
    const carried = readCarried(evidence, carriedReceipt, names);
    if (carried !== undefined) addFact(carried);
    // An operation's own facts follow its last boundary when all are placed.
    if (
      operation === undefined ||
      operation.logicalReceipt === undefined ||
      operation.boundaryIds.at(-1) !== boundary.boundaryId ||
      earlierUnplaced
    ) {
      continue;
    }
    const operationEvidence: LedgerFactEvidence = {
      kind: 'operations',
      id: operation.operationId,
    };
    const unnamed = listedCommits(operation.logicalReceipt).filter(
      (commit) => !names!.commits.has(commit),
    );
    if (unnamed.length > 0) {
      const checked = operation.boundaryIds.every(
        (id) => boundaryById.get(id)?.check !== undefined,
      );
      addFact(
        commitFact(operationEvidence, unnamed, branch, checked),
        checked ? 'made' : 'gained',
        branch,
      );
    }
    const operationCarried = readCarried(
      operationEvidence,
      operation.logicalReceipt,
      names,
    );
    if (operationCarried !== undefined) addFact(operationCarried);
  }
}

/** Current request proof, in milestone and receipt order (delivered-runs-2). */
export function projectDelivery(
  rootSessionId: string,
  command: string,
  record: PlaybookDeliveryRecord | undefined,
  ledger: PlaybookEffectLedger,
): DeliveryProjection | undefined {
  if (record === undefined) return undefined;
  const { milestones } = record;
  const boundaryIds = new Set(record.boundaryIds);
  const commits: DeliveryCommit[] = [];
  const seen = new Set<string>();
  if (boundaryIds.size > 0) {
    visitLedgerFacts(ledger, (id) => !boundaryIds.has(id), (fact, standing, branch) => {
      if (standing === undefined || fact.commits === undefined) return;
      for (const oid of fact.commits) {
        const identity = JSON.stringify([oid, standing, branch]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        commits.push({ oid, standing, ...(branch === undefined ? {} : { branch }) });
      }
    });
  }
  if (milestones.length === 0 && commits.length === 0) return undefined;
  return { rootSessionId, command, complete: milestones.some(({ complete }) => complete), milestones, commits };
}

function deliveryField(value: string): string {
  let text = '';
  let length = 0;
  for (const scalar of value) {
    if (length === 160) return `${text}…`;
    text += /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(scalar) ? ' ' : scalar;
    length++;
  }
  return text;
}

const DELIVERY_MILESTONE_LIMIT = 4;
const DELIVERY_LIST_LIMIT = 8;
const DELIVERY_SEPARATOR = ` ${MARK_SEP} `;

/** Bounded delivery lines for a stop or a normal finish (delivered-runs-3, -9). */
export function renderDelivery(
  projection: Pick<DeliveryProjection, 'command' | 'milestones' | 'commits'>,
): string[] {
  const command = deliveryField(projection.command);
  const milestones = [...projection.milestones].reverse();
  const complete = milestones.findIndex((milestone) => milestone.complete);
  if (complete > 0) milestones.unshift(...milestones.splice(complete, 1));
  const lines = milestones.slice(0, DELIVERY_MILESTONE_LIMIT).map((milestone) => {
    const label = milestone.complete ? 'Delivered' : 'Progress';
    const identifiers = milestone.identifiers.slice(0, DELIVERY_LIST_LIMIT).map(
      ({ name, value }) => `${deliveryField(name)}=${deliveryField(value)}`,
    );
    const omitted = milestone.identifiers.length - identifiers.length;
    if (omitted > 0) identifiers.push(`+${omitted} more`);
    return [`${label} ${command}: ${deliveryField(milestone.meaning)}`, ...identifiers]
      .join(DELIVERY_SEPARATOR);
  });
  const omittedMilestones = milestones.length - lines.length;
  if (omittedMilestones > 0) lines.push(`${MARK_SEP} +${omittedMilestones} more`);
  if (projection.commits.length > 0) {
    const commits = projection.commits.slice(-DELIVERY_LIST_LIMIT).map(({ oid, standing, branch }) => {
      const label = standing === 'already-at' ? 'already at' : standing;
      const maker = standing === 'gained' ? ' (maker unknown)' : '';
      const on = branch === undefined ? '' : ` ${MARK_BRANCH} ${deliveryField(branch)}`;
      return `${label} ${deliveryField(oid)}${maker}${on}`;
    });
    const omitted = projection.commits.length - commits.length;
    if (omitted > 0) commits.push(`+${omitted} more`);
    lines.push(`Commits ${command}: ${commits.join(DELIVERY_SEPARATOR)}`);
  }
  return lines;
}

/** DR-115 §3: the identities, by kind, of the evidence a settled reply carried. */
export interface ReportedEvidence {
  readonly boundaries: readonly string[];
  readonly operations: readonly string[];
  readonly named: readonly string[];
}

export function emptyReportedEvidence(): ReportedEvidence {
  return { boundaries: [], operations: [], named: [] };
}

/** Whether `reported` names `evidence` under its own kind. */
export function isReportedEvidence(
  reported: ReportedEvidence,
  evidence: LedgerFactEvidence,
): boolean {
  return reported[evidence.kind].includes(evidence.id);
}

/** `reported` with every piece of `evidence` added, each list in first-seen order. */
export function addReportedEvidence(
  reported: ReportedEvidence,
  evidence: readonly LedgerFactEvidence[],
): ReportedEvidence {
  const next = {
    boundaries: [...reported.boundaries],
    operations: [...reported.operations],
    named: [...reported.named],
  };
  for (const { kind, id } of evidence) {
    if (!next[kind].includes(id)) next[kind].push(id);
  }
  return next;
}

/**
 * CAPTAIN-41: the `reportedEvidence` a snapshot from a release before it
 * reads from its `presentedEffectPrefix`, its omission meaning the ledger's
 * boundary count, against the ledger as that snapshot's writer left it — no
 * named commit, each complete operation whose last boundary lies before the
 * prefix, and each complete boundary before it that belongs to no logical
 * operation or to one so named.
 */
export function legacyReportedEvidence(
  ledger: PlaybookEffectLedger,
  presentedEffectPrefix: number = ledger.boundaries.length,
): ReportedEvidence {
  const sequenceById = new Map(
    ledger.boundaries.map((boundary) => [boundary.boundaryId, boundary.sequence]),
  );
  const operations = ledger.logicalOperations
    .filter(
      (operation) =>
        operation.logicalReceipt !== undefined &&
        (sequenceById.get(operation.boundaryIds.at(-1)!) ?? Infinity) <=
          presentedEffectPrefix,
    )
    .map(({ operationId }) => operationId);
  const boundaries = ledger.boundaries
    .filter(
      (boundary) =>
        boundary.sequence <= presentedEffectPrefix &&
        boundary.physicalReceipt !== undefined &&
        (boundary.logicalOperationId === undefined ||
          operations.includes(boundary.logicalOperationId)),
    )
    .map(({ boundaryId }) => boundaryId);
  return { boundaries, operations, named: [] };
}

/**
 * CAPTAIN-41: the intrinsic rule for `reportedEvidence` against its ledger —
 * three lists of unique identities, `boundaries` naming complete boundaries,
 * `operations` operations with a complete `logicalReceipt`, and `named`
 * boundaries that record `namedCommit`. Returns a detached copy.
 */
export function assertReportedEvidence(
  value: unknown,
  ledger: PlaybookEffectLedger,
  label = 'reportedEvidence',
): ReportedEvidence {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(',') !== 'boundaries,named,operations') {
    throw new TypeError(`${label} must hold exactly boundaries, operations, and named`);
  }
  const complete = new Set(
    ledger.boundaries
      .filter((boundary) => boundary.physicalReceipt !== undefined)
      .map(({ boundaryId }) => boundaryId),
  );
  const finished = new Set(
    ledger.logicalOperations
      .filter((operation) => operation.logicalReceipt !== undefined)
      .map(({ operationId }) => operationId),
  );
  const named = new Set(
    ledger.boundaries
      .filter((boundary) => boundary.namedCommit !== undefined)
      .map(({ boundaryId }) => boundaryId),
  );
  const list = (kind: keyof ReportedEvidence, allowed: Set<string>): string[] => {
    const entries = record[kind];
    if (!Array.isArray(entries)) throw new TypeError(`${label}.${kind} must be an array`);
    const seen = new Set<string>();
    for (let index = 0; index < entries.length; index += 1) {
      if (!Object.hasOwn(entries, index)) throw new TypeError(`${label}.${kind} must not be sparse`);
      const entry: unknown = entries[index];
      if (typeof entry !== 'string') throw new TypeError(`${label}.${kind} must hold identities`);
      if (seen.has(entry)) throw new TypeError(`${label}.${kind} must hold unique identities`);
      if (!allowed.has(entry)) {
        throw new TypeError(`${label}.${kind} names evidence its ledger does not hold`);
      }
      seen.add(entry);
    }
    return [...seen];
  };
  return {
    boundaries: list('boundaries', complete),
    operations: list('operations', finished),
    named: list('named', named),
  };
}
