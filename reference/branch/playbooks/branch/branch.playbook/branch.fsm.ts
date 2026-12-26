// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** `branch` takes no construction input: the caller's request arrives with the entry event. */
export type BranchMachineInput = Readonly<Record<string, never>>;

export type BranchOutput =
  | { status: 'branched'; branch: string; baseRevision: string; issueSummary: string }
  | { status: 'continued'; branch: string; baseRevision: string; issueSummary: string }
  | { status: 'refused'; coderOutput: string }
  | { status: 'refused'; reason: 'new-branch-checks-failed' | 'continuation-checks-failed' }
  | { status: 'checkout-unconfirmed'; branch: string };

export type ResumableStateId = 'nameBranch';
export type InterruptTargetId = 'nameBranch';

export interface PendingBossQuestion {
  questionId: string;
  resumeStateId: ResumableStateId;
  sourceItem: string;
  asker: { kind: 'captain' } | { kind: 'role'; roleId: string };
  question: string;
}

export interface PlayerInput {
  stateId: string;
  role: 'coder';
  sourceItem: string;
  prompt: string;
  result: Readonly<Record<string, string>>;
  /** Backs the `<caller-input>` placeholder. */
  callerInput: string | undefined;
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
}

export type PlayerOutput =
  | {
      guard: 'newBranch';
      branch: string;
      issueNumber: number | string;
      issueSummary: string;
      deliveryRemote: string;
      deliveryRepository: string;
      deliveryBase: string;
    }
  | {
      guard: 'continueBranch';
      branch: string;
      issueSummary: string;
      deliveryRemote: string;
      deliveryRepository: string;
      deliveryBase: string;
    }
  | { guard: 'refused'; coderOutput: string }
  | { guard: 'needsBossReply'; question: string };

export interface ScriptInput {
  stateId: string;
  sourceItem: string;
  command: string;
  values: Readonly<Record<string, string | undefined>>;
  result: Readonly<Record<string, string>>;
  keepStdout?: true;
}

export type ScriptOutput =
  | { guard: 'commitRead'; exitStatus: number; stdout: string }
  | { guard: 'noCommit'; exitStatus: number; stdout: string }
  | { guard: 'nameAvailable'; exitStatus: number }
  | { guard: 'checksRefused'; exitStatus: number }
  | { guard: 'branched'; exitStatus: number }
  | { guard: 'checkoutUnconfirmed'; exitStatus: number }
  | { guard: 'continued'; exitStatus: number };

export interface BranchContext {
  /** The complete caller input, as received with the entry event. */
  callerInput?: string;
  /** The commit the HEAD read printed: the entry revision. Unset until that command succeeds. */
  baseRevision?: string;
  branch?: string;
  /** Unpadded decimal string, `0` denoting no issue; set for a new branch only. */
  issueNumber?: string;
  issueSummary?: string;
  deliveryRemote?: string;
  deliveryRepository?: string;
  deliveryBase?: string;
  /** The terminal result `branch` returns. */
  result?: BranchOutput;
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
  lastError?: JsonValue;
}

export type BranchEvent =
  | { type: 'BOSS_INTENT'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: InterruptTargetId }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export const concurrentRoleSets: readonly (readonly string[])[] = [];

const HEAD_READ_FAILED = "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.";

const READ_HEAD_COMMAND = [
  "commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||",
  "  { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }",
  "printf %s \"$commit\"",
].join('\n');

const NAME_BRANCH_PROMPT = [
  "Name the delivery branch in a short, read-only reply.",
  "Identify the delivery remote by name, its GitHub repository (HOST/OWNER/REPO) and the requested default branch, or `:default` if no base was supplied. Look up only missing remote or issue context.",
  "Ask Boss one specific question if the operation, destination, issue or work is ambiguous. Refuse with the reason if the destination conflicts or a named issue is missing or unreadable.",
  "Use issue and comment facts already read for this request. If missing, read the named issue with `gh issue view --comments --json title,body,comments`. Use its URL as given or resolve a bare number with `--repo` in the delivery repository.",
  "Choose continuation only when Boss explicitly asks to continue work on a named existing branch. Give its exact name, including any slashes. A mention, the current checkout or a collision alone never authorizes reuse.",
  "Otherwise propose a new `issue-N-short-kebab-slug` for issue N or a short kebab-case request slug without an issue. Give the issue number or 0 for no issue.",
  "State the choice and summarize the issue and its comments or the request in one sentence. Leave all checks and checkout to the workflow. Do not change files, refs or commits.",
  "",
  "> Original request: <caller-input>",
].join('\n');

const CHECK_NEW_BRANCH_COMMAND = [
  "branch='<branch>'",
  "revision='<base-revision>'",
  "remote='<delivery-remote>'",
  "repository='<delivery-repository>'",
  "base='<delivery-base>'",
  "issue='<issue-number>'",
  "node -e '",
  "const { spawnSync } = require(\"node:child_process\");",
  "const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);",
  "function fail(reason) {",
  "  console.error(reason);",
  "  process.exit(1);",
  "}",
  "function run(tool, ...args) {",
  "  const result = spawnSync(tool, args, { encoding: \"utf8\", stdio: [\"ignore\", \"pipe\", \"pipe\"] });",
  "  if (result.status !== 0 || result.error) fail(tool + \" \" + args[0] + \" failed\");",
  "  return result.stdout;",
  "}",
  "const git = (...args) => run(\"git\", ...args);",
  "const ref = \"refs/heads/\" + branch;",
  "function checkHead() {",
  "  if (git(\"rev-parse\", \"--verify\", \"HEAD^{commit}\") !== revision + \"\\n\") fail(\"HEAD changed\");",
  "}",
  "checkHead();",
  "git(\"check-ref-format\", ref);",
  "if (git(\"check-ref-format\", \"--branch\", branch) !== branch + \"\\n\") fail(\"Invalid branch name\");",
  "if (!/^[a-z0-9][a-z0-9.-]*\\/[a-z0-9_.-]+\\/[a-z0-9_.-]+$/i.test(repository) ||",
  "    !remote || remote.startsWith(\"-\") || !base) fail(\"Invalid destination\");",
  "const [host, owner, name] = repository.split(\"/\");",
  "const push = git(\"remote\", \"get-url\", \"--push\", \"--all\", \"--\", remote).replace(/\\n$/, \"\");",
  "const urls = [\"https://\" + repository, \"ssh://git@\" + repository, \"git@\" + host + \":\" + owner + \"/\" + name];",
  "if (!urls.some(url => [url, url + \".git\"].some(value => value.toLowerCase() === push.toLowerCase())))",
  "  fail(\"Push destination mismatch\");",
  "run(\"gh\", \"auth\", \"status\", \"--hostname\", host);",
  "const repo = JSON.parse(run(\"gh\", \"repo\", \"view\", repository, \"--json\", \"nameWithOwner,defaultBranchRef\"));",
  "const target = repo.defaultBranchRef?.name;",
  "if (typeof repo.nameWithOwner !== \"string\" || repo.nameWithOwner.toLowerCase() !== (owner + \"/\" + name).toLowerCase() ||",
  "    typeof target !== \"string\" || !target.trim() || (base !== \":default\" && base !== target))",
  "  fail(\"Repository or default branch mismatch\");",
  "if (!/^(0|[1-9][0-9]*)$/.test(issue) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(branch) ||",
  "    (issue !== \"0\" && !branch.startsWith(\"issue-\" + issue + \"-\"))) fail(\"Invalid new branch name\");",
  "if (git(\"for-each-ref\", \"--format=%(refname)\", \"--\", ref) !== \"\") fail(\"Local branch already exists\");",
  "if (git(\"ls-remote\", \"--get-url\", \"--\", push) !== push + \"\\n\") fail(\"Push URL was redirected\");",
  "if (git(\"ls-remote\", \"--heads\", \"--\", push, ref) !== \"\") fail(\"Remote branch already exists\");",
  "checkHead();",
  "' -- \"$branch\" \"$revision\" \"$remote\" \"$repository\" \"$base\" \"$issue\"",
].join('\n');

const CREATE_BRANCH_COMMAND = [
  "branch='<branch>'",
  "revision='<base-revision>'",
  "remote='<delivery-remote>'",
  "repository='<delivery-repository>'",
  "base='<delivery-base>'",
  "issue='<issue-number>'",
  "node -e '",
  "const { spawnSync } = require(\"node:child_process\");",
  "const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);",
  "function fail(reason) {",
  "  console.error(reason);",
  "  process.exit(1);",
  "}",
  "function run(tool, ...args) {",
  "  const result = spawnSync(tool, args, { encoding: \"utf8\", stdio: [\"ignore\", \"pipe\", \"pipe\"] });",
  "  if (result.status !== 0 || result.error) fail(tool + \" \" + args[0] + \" failed\");",
  "  return result.stdout;",
  "}",
  "const git = (...args) => run(\"git\", ...args);",
  "const ref = \"refs/heads/\" + branch;",
  "function checkHead() {",
  "  if (git(\"rev-parse\", \"--verify\", \"HEAD^{commit}\") !== revision + \"\\n\") fail(\"HEAD changed\");",
  "}",
  "checkHead();",
  "git(\"check-ref-format\", ref);",
  "if (git(\"check-ref-format\", \"--branch\", branch) !== branch + \"\\n\") fail(\"Invalid branch name\");",
  "if (!/^[a-z0-9][a-z0-9.-]*\\/[a-z0-9_.-]+\\/[a-z0-9_.-]+$/i.test(repository) ||",
  "    !remote || remote.startsWith(\"-\") || !base) fail(\"Invalid destination\");",
  "const [host, owner, name] = repository.split(\"/\");",
  "const push = git(\"remote\", \"get-url\", \"--push\", \"--all\", \"--\", remote).replace(/\\n$/, \"\");",
  "const urls = [\"https://\" + repository, \"ssh://git@\" + repository, \"git@\" + host + \":\" + owner + \"/\" + name];",
  "if (!urls.some(url => [url, url + \".git\"].some(value => value.toLowerCase() === push.toLowerCase())))",
  "  fail(\"Push destination mismatch\");",
  "run(\"gh\", \"auth\", \"status\", \"--hostname\", host);",
  "const repo = JSON.parse(run(\"gh\", \"repo\", \"view\", repository, \"--json\", \"nameWithOwner,defaultBranchRef\"));",
  "const target = repo.defaultBranchRef?.name;",
  "if (typeof repo.nameWithOwner !== \"string\" || repo.nameWithOwner.toLowerCase() !== (owner + \"/\" + name).toLowerCase() ||",
  "    typeof target !== \"string\" || !target.trim() || (base !== \":default\" && base !== target))",
  "  fail(\"Repository or default branch mismatch\");",
  "if (!/^(0|[1-9][0-9]*)$/.test(issue) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(branch) ||",
  "    (issue !== \"0\" && !branch.startsWith(\"issue-\" + issue + \"-\"))) fail(\"Invalid new branch name\");",
  "if (git(\"for-each-ref\", \"--format=%(refname)\", \"--\", ref) !== \"\") fail(\"Local branch already exists\");",
  "if (git(\"ls-remote\", \"--get-url\", \"--\", push) !== push + \"\\n\") fail(\"Push URL was redirected\");",
  "if (git(\"ls-remote\", \"--heads\", \"--\", push, ref) !== \"\") fail(\"Remote branch already exists\");",
  "checkHead();",
  "git(\"switch\", \"-c\", branch);",
  "if (git(\"symbolic-ref\", \"--quiet\", \"HEAD\") !== ref + \"\\n\") fail(\"Named branch is not checked out\");",
  "checkHead();",
  "' -- \"$branch\" \"$revision\" \"$remote\" \"$repository\" \"$base\" \"$issue\"",
].join('\n');

const VERIFY_CONTINUATION_COMMAND = [
  "branch='<branch>'",
  "revision='<base-revision>'",
  "remote='<delivery-remote>'",
  "repository='<delivery-repository>'",
  "base='<delivery-base>'",
  "node -e '",
  "const { spawnSync } = require(\"node:child_process\");",
  "const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);",
  "function fail(reason) {",
  "  console.error(reason);",
  "  process.exit(1);",
  "}",
  "function run(tool, ...args) {",
  "  const result = spawnSync(tool, args, { encoding: \"utf8\", stdio: [\"ignore\", \"pipe\", \"pipe\"] });",
  "  if (result.status !== 0 || result.error) fail(tool + \" \" + args[0] + \" failed\");",
  "  return result.stdout;",
  "}",
  "const git = (...args) => run(\"git\", ...args);",
  "const ref = \"refs/heads/\" + branch;",
  "function checkHead() {",
  "  if (git(\"rev-parse\", \"--verify\", \"HEAD^{commit}\") !== revision + \"\\n\") fail(\"HEAD changed\");",
  "}",
  "checkHead();",
  "git(\"check-ref-format\", ref);",
  "if (git(\"check-ref-format\", \"--branch\", branch) !== branch + \"\\n\") fail(\"Invalid branch name\");",
  "if (!/^[a-z0-9][a-z0-9.-]*\\/[a-z0-9_.-]+\\/[a-z0-9_.-]+$/i.test(repository) ||",
  "    !remote || remote.startsWith(\"-\") || !base) fail(\"Invalid destination\");",
  "const [host, owner, name] = repository.split(\"/\");",
  "const push = git(\"remote\", \"get-url\", \"--push\", \"--all\", \"--\", remote).replace(/\\n$/, \"\");",
  "const urls = [\"https://\" + repository, \"ssh://git@\" + repository, \"git@\" + host + \":\" + owner + \"/\" + name];",
  "if (!urls.some(url => [url, url + \".git\"].some(value => value.toLowerCase() === push.toLowerCase())))",
  "  fail(\"Push destination mismatch\");",
  "run(\"gh\", \"auth\", \"status\", \"--hostname\", host);",
  "const repo = JSON.parse(run(\"gh\", \"repo\", \"view\", repository, \"--json\", \"nameWithOwner,defaultBranchRef\"));",
  "const target = repo.defaultBranchRef?.name;",
  "if (typeof repo.nameWithOwner !== \"string\" || repo.nameWithOwner.toLowerCase() !== (owner + \"/\" + name).toLowerCase() ||",
  "    typeof target !== \"string\" || !target.trim() || (base !== \":default\" && base !== target))",
  "  fail(\"Repository or default branch mismatch\");",
  "if (branch === target) fail(\"Cannot continue on the default branch\");",
  "if (git(\"symbolic-ref\", \"--quiet\", \"HEAD\") !== ref + \"\\n\") fail(\"Named branch is not checked out\");",
  "checkHead();",
  "' -- \"$branch\" \"$revision\" \"$remote\" \"$repository\" \"$base\"",
].join('\n');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Narrows an unknown done event to its actor output record. */
function actorOutput(event: unknown): Record<string, unknown> | undefined {
  if (!isRecord(event)) return undefined;
  const output = event.output;
  return isRecord(output) ? output : undefined;
}

function actorError(event: unknown): unknown {
  return isRecord(event) ? event.error : undefined;
}

/** True where a script actor reported `guard` with an exit status consistent with it. */
function scriptExited(event: unknown, guard: string, zero: boolean): boolean {
  const output = actorOutput(event);
  if (output === undefined || output.guard !== guard) return false;
  const status = output.exitStatus;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 0) return false;
  return zero ? status === 0 : status > 0;
}

function keptStdout(event: unknown): string | undefined {
  const stdout = actorOutput(event)?.stdout;
  return typeof stdout === 'string' ? stdout : undefined;
}

/** A nonnegative JSON safe integer or a nonempty string of ASCII decimal digits, as its unpadded decimal string. */
function issueNumberText(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? String(Math.abs(value)) : undefined;
  }
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
    const unpadded = value.replace(/^0+/, '');
    return unpadded === '' ? '0' : unpadded;
  }
  return undefined;
}

interface Destination {
  branch: string;
  issueSummary: string;
  deliveryRemote: string;
  deliveryRepository: string;
  deliveryBase: string;
}

function destination(output: Record<string, unknown>): Destination | undefined {
  const { branch, issueSummary, deliveryRemote, deliveryRepository, deliveryBase } = output;
  if (
    !nonBlank(branch) ||
    !nonBlank(issueSummary) ||
    !nonBlank(deliveryRemote) ||
    !nonBlank(deliveryRepository) ||
    !nonBlank(deliveryBase)
  ) {
    return undefined;
  }
  return { branch, issueSummary, deliveryRemote, deliveryRepository, deliveryBase };
}

function newBranchChoice(event: unknown): (Destination & { issueNumber: string }) | undefined {
  const output = actorOutput(event);
  if (output === undefined || output.guard !== 'newBranch') return undefined;
  const chosen = destination(output);
  const issueNumber = issueNumberText(output.issueNumber);
  return chosen === undefined || issueNumber === undefined ? undefined : { ...chosen, issueNumber };
}

function continuationChoice(event: unknown): Destination | undefined {
  const output = actorOutput(event);
  if (output === undefined || output.guard !== 'continueBranch') return undefined;
  return destination(output);
}

function coderRefusal(event: unknown): string | undefined {
  const output = actorOutput(event);
  if (output === undefined || output.guard !== 'refused') return undefined;
  return nonBlank(output.coderOutput) ? output.coderOutput : undefined;
}

function bossQuestion(event: unknown): string | undefined {
  const output = actorOutput(event);
  if (output === undefined || output.guard !== 'needsBossReply') return undefined;
  return nonBlank(output.question) ? output.question : undefined;
}

function hasEntryRevision(context: BranchContext): boolean {
  return typeof context.baseRevision === 'string';
}

function hasDestination(context: BranchContext): boolean {
  return (
    typeof context.branch === 'string' &&
    typeof context.deliveryRemote === 'string' &&
    typeof context.deliveryRepository === 'string' &&
    typeof context.deliveryBase === 'string'
  );
}

function preparedBranch(
  context: BranchContext,
): { branch: string; baseRevision: string; issueSummary: string } | undefined {
  const { branch, baseRevision, issueSummary } = context;
  if (typeof branch !== 'string' || typeof baseRevision !== 'string' || typeof issueSummary !== 'string') {
    return undefined;
  }
  return { branch, baseRevision, issueSummary };
}

function normalizeError(error: unknown): JsonValue {
  if (error instanceof Error) {
    return typeof error.stack === 'string'
      ? { name: error.name, message: error.message, stack: error.stack }
      : { name: error.name, message: error.message };
  }
  return { name: 'Error', message: typeof error === 'string' ? error : 'Unknown actor error' };
}

function terminalResult(context: BranchContext): BranchOutput {
  if (context.result === undefined) {
    throw new Error('branch reached a final state without a terminal result');
  }
  return context.result;
}

/** One guarded root `BOSS_INTERRUPT` arm per jumpable state. */
function bossInterrupts(ids: readonly InterruptTargetId[]) {
  return ids.map(
    (targetId) =>
      ({
        guard: { type: 'interruptTo', params: { targetId } },
        target: `#${targetId}`,
        reenter: true,
        actions: 'prepareInterrupt',
      }) as const,
  );
}

/** One guarded `BOSS_REPLY` arm per working leaf that may wait for Boss. */
function resumableStates(ids: readonly ResumableStateId[]) {
  return ids.map(
    (stateId) =>
      ({
        guard: { type: 'replyResumes', params: { stateId } },
        target: `#${stateId}`,
        actions: 'storeBossReply',
      }) as const,
  );
}

export const branchMachine = setup({
  types: {
    context: {} as BranchContext,
    events: {} as BranchEvent,
    input: {} as BranchMachineInput,
    output: {} as BranchOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
  },
  actions: {
    'playbook.acceptedOutcome': (
      _args,
      _params: { source: string; target: string; acceptedOutcome: string },
    ) => undefined,
    startRequest: assign(({ event }) => ({
      callerInput: event.type === 'BOSS_INTENT' ? event.bossIntent : undefined,
      baseRevision: undefined,
      branch: undefined,
      issueNumber: undefined,
      issueSummary: undefined,
      deliveryRemote: undefined,
      deliveryRepository: undefined,
      deliveryBase: undefined,
      result: undefined,
      pendingBossQuestion: undefined,
      bossReply: undefined,
      lastError: undefined,
    })),
    prepareInterrupt: assign({
      branch: undefined,
      issueNumber: undefined,
      issueSummary: undefined,
      deliveryRemote: undefined,
      deliveryRepository: undefined,
      deliveryBase: undefined,
      result: undefined,
      pendingBossQuestion: undefined,
      bossReply: undefined,
      lastError: undefined,
    }),
    rememberBaseRevision: assign(({ event }) => {
      const stdout = keptStdout(event);
      return stdout === undefined ? {} : { baseRevision: stdout };
    }),
    rememberNewBranch: assign(({ event }) => newBranchChoice(event) ?? {}),
    rememberContinuation: assign(({ event }) => {
      const chosen = continuationChoice(event);
      return chosen === undefined ? {} : { ...chosen, issueNumber: undefined };
    }),
    returnCoderRefusal: assign(({ event }) => {
      const coderOutput = coderRefusal(event);
      const result: BranchOutput | undefined =
        coderOutput === undefined ? undefined : { status: 'refused', coderOutput };
      return { result };
    }),
    returnBranched: assign(({ context }) => {
      const prepared = preparedBranch(context);
      const result: BranchOutput | undefined =
        prepared === undefined ? undefined : { status: 'branched', ...prepared };
      return { result };
    }),
    returnContinued: assign(({ context }) => {
      const prepared = preparedBranch(context);
      const result: BranchOutput | undefined =
        prepared === undefined ? undefined : { status: 'continued', ...prepared };
      return { result };
    }),
    returnNewBranchChecksFailed: assign((): { result: BranchOutput } => ({
      result: { status: 'refused', reason: 'new-branch-checks-failed' },
    })),
    returnContinuationChecksFailed: assign((): { result: BranchOutput } => ({
      result: { status: 'refused', reason: 'continuation-checks-failed' },
    })),
    returnCheckoutUnconfirmed: assign(({ context }) => {
      const result: BranchOutput | undefined =
        typeof context.branch === 'string'
          ? { status: 'checkout-unconfirmed', branch: context.branch }
          : undefined;
      return { result };
    }),
    setPendingBossQuestion: assign(({ event }) => {
      const question = bossQuestion(event);
      const pendingBossQuestion: PendingBossQuestion | undefined =
        question === undefined
          ? undefined
          : {
              questionId: 'nameBranch',
              resumeStateId: 'nameBranch',
              sourceItem: 'branch-1',
              asker: { kind: 'role', roleId: 'coder' },
              question,
            };
      return { pendingBossQuestion, bossReply: undefined };
    }),
    storeBossReply: assign(({ event }) => (event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {})),
    clearBossReplyContext: assign({ pendingBossQuestion: undefined, bossReply: undefined }),
    rememberHeadReadFailure: assign((): { lastError: JsonValue } => ({
      lastError: { name: 'Error', message: HEAD_READ_FAILED },
    })),
    rememberActorError: assign(({ event }) => ({ lastError: normalizeError(actorError(event)) })),
    rememberMalformedOutput: assign((): { lastError: JsonValue } => ({
      lastError: { name: 'Error', message: 'The step returned output that matches none of its declared results.' },
    })),
    rememberInvalidReply: assign((): { lastError: JsonValue } => ({
      lastError: { name: 'Error', message: 'Boss reply was empty or answered no pending question.' },
    })),
  },
  guards: {
    entryHasRequest: ({ event }) => event.type === 'BOSS_INTENT' && nonBlank(event.bossIntent),
    interruptTo: ({ context, event }, params: { targetId: InterruptTargetId }) =>
      event.type === 'BOSS_INTERRUPT' &&
      event.targetId === params.targetId &&
      nonBlank(context.callerInput) &&
      hasEntryRevision(context),
    replyResumes: ({ context, event }, params: { stateId: ResumableStateId }) => {
      const pending = context.pendingBossQuestion;
      return (
        event.type === 'BOSS_REPLY' &&
        nonBlank(event.answer) &&
        pending !== undefined &&
        pending.resumeStateId === params.stateId &&
        (event.questionId === undefined || event.questionId === pending.questionId)
      );
    },
    commitRead: ({ context, event }) =>
      scriptExited(event, 'commitRead', true) &&
      keptStdout(event) !== undefined &&
      typeof context.callerInput === 'string',
    noCommit: ({ event }) => scriptExited(event, 'noCommit', false),
    newBranchChosen: ({ context, event }) => newBranchChoice(event) !== undefined && hasEntryRevision(context),
    continuationChosen: ({ context, event }) =>
      continuationChoice(event) !== undefined && hasEntryRevision(context),
    coderRefused: ({ event }) => coderRefusal(event) !== undefined,
    coderAsksBoss: ({ event }) => bossQuestion(event) !== undefined,
    nameAvailable: ({ context, event }) =>
      scriptExited(event, 'nameAvailable', true) &&
      hasEntryRevision(context) &&
      hasDestination(context) &&
      typeof context.issueNumber === 'string',
    newBranchChecksRefused: ({ event }) => scriptExited(event, 'checksRefused', false),
    branched: ({ context, event }) =>
      scriptExited(event, 'branched', true) && preparedBranch(context) !== undefined,
    checkoutUnconfirmed: ({ context, event }) =>
      scriptExited(event, 'checkoutUnconfirmed', false) && typeof context.branch === 'string',
    continued: ({ context, event }) =>
      scriptExited(event, 'continued', true) && preparedBranch(context) !== undefined,
    continuationChecksRefused: ({ event }) => scriptExited(event, 'checksRefused', false),
  },
}).createMachine({
  id: 'branch',
  description:
    'Prepares one delivery at the current commit by creating a new delivery branch or verifying explicit continuation.',
  initial: 'ready',
  context: {},
  output: ({ context }) => terminalResult(context),
  on: {
    BOSS_INTERRUPT: bossInterrupts(['nameBranch']),
  },
  states: {
    ready: {
      id: 'ready',
      description: 'Waiting for the caller to give the development request.',
      tags: ['playbook.parked'],
      meta: {
        playbook: {
          stateId: 'ready',
          description: 'Waiting for the caller to give the development request.',
        },
      },
      on: {
        BOSS_INTENT: { guard: 'entryHasRequest', target: 'readHead', actions: 'startRequest' },
      },
    },
    readHead: {
      id: 'readHead',
      description: 'Reading the commit at HEAD as the entry revision.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'readHead',
          description: 'Reading the commit at HEAD as the entry revision.',
        },
      },
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'readHead',
          sourceItem: 'branch-20',
          command: READ_HEAD_COMMAND,
          values: {},
          result: {
            commitRead: "The command exited with status zero. Output shall include `baseRevision: <standard output>`.",
            noCommit: "The command exited with a nonzero status.",
          },
          keepStdout: true,
        }),
        onDone: [
          { guard: 'commitRead', target: 'nameBranch', actions: 'rememberBaseRevision' },
          { guard: 'noCommit', target: 'failed', actions: 'rememberHeadReadFailure' },
          { target: 'failed', actions: 'rememberMalformedOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    nameBranch: {
      id: 'nameBranch',
      description: 'Coder names the delivery branch and its destination.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'nameBranch',
          description: 'Coder names the delivery branch and its destination.',
          role: 'coder',
        },
      },
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'nameBranch',
          role: 'coder',
          sourceItem: 'branch-1',
          prompt: NAME_BRANCH_PROMPT,
          result: {
            newBranch: "Coder's reply affirmatively supports, independent of its presentation, the choice of a new branch. Output shall include `branch: <proposed new branch name>`, `issueNumber: <issue number as a nonnegative JSON safe integer or a nonempty string of ASCII decimal digits, 0 for no issue>`, `issueSummary: <one-sentence summary of the issue and its comments or the request>`, `deliveryRemote: <delivery remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch, or :default if no base was supplied>`.",
            continueBranch: "Coder's reply affirmatively supports, independent of its presentation, the choice of continuation on a named existing branch. Output shall include `branch: <exact name of the existing branch, including any slashes>`, `issueSummary: <one-sentence summary of the issue and its comments or the request>`, `deliveryRemote: <delivery remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch, or :default if no base was supplied>`.",
            refused: "Coder's reply affirmatively supports, independent of its presentation, a refusal with its reason. Output shall include `coderOutput: <verbatim final text>`.",
            needsBossReply:
              "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          callerInput: context.callerInput,
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: 'newBranchChosen',
            target: 'checkNewBranch',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'nameBranch', target: 'checkNewBranch', acceptedOutcome: 'newBranch' },
              },
              'rememberNewBranch',
              'clearBossReplyContext',
            ],
          },
          {
            guard: 'continuationChosen',
            target: 'verifyContinuation',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'nameBranch',
                  target: 'verifyContinuation',
                  acceptedOutcome: 'continueBranch',
                },
              },
              'rememberContinuation',
              'clearBossReplyContext',
            ],
          },
          {
            guard: 'coderRefused',
            target: 'refusedByCoder',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'nameBranch', target: 'refusedByCoder', acceptedOutcome: 'refused' },
              },
              'returnCoderRefusal',
              'clearBossReplyContext',
            ],
          },
          {
            guard: 'coderAsksBoss',
            target: 'awaitBossReply',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'nameBranch', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' },
              },
              'setPendingBossQuestion',
            ],
          },
          { target: 'failed', actions: ['clearBossReplyContext', 'rememberMalformedOutput'] },
        ],
        onError: { target: 'failed', actions: ['clearBossReplyContext', 'rememberActorError'] },
      },
    },
    checkNewBranch: {
      id: 'checkNewBranch',
      description: 'Checking the new branch name and destination without checkout.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'checkNewBranch',
          description: 'Checking the new branch name and destination without checkout.',
        },
      },
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkNewBranch',
          sourceItem: 'branch-14',
          command: CHECK_NEW_BRANCH_COMMAND,
          values: {
            branch: context.branch,
            'base-revision': context.baseRevision,
            'delivery-remote': context.deliveryRemote,
            'delivery-repository': context.deliveryRepository,
            'delivery-base': context.deliveryBase,
            'issue-number': context.issueNumber,
          },
          result: {
            nameAvailable: "The command exited with status zero.",
            checksRefused: "The command exited with a nonzero status.",
          },
        }),
        onDone: [
          { guard: 'nameAvailable', target: 'createBranch' },
          {
            guard: 'newBranchChecksRefused',
            target: 'newBranchChecksFailed',
            actions: 'returnNewBranchChecksFailed',
          },
          { target: 'failed', actions: 'rememberMalformedOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    createBranch: {
      id: 'createBranch',
      description: 'Rechecking, then creating and attaching the new branch and confirming it.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'createBranch',
          description: 'Rechecking, then creating and attaching the new branch and confirming it.',
        },
      },
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'createBranch',
          sourceItem: 'branch-15',
          command: CREATE_BRANCH_COMMAND,
          values: {
            branch: context.branch,
            'base-revision': context.baseRevision,
            'delivery-remote': context.deliveryRemote,
            'delivery-repository': context.deliveryRepository,
            'delivery-base': context.deliveryBase,
            'issue-number': context.issueNumber,
          },
          result: {
            branched: "The command exited with status zero.",
            checkoutUnconfirmed: "The command exited with a nonzero status.",
          },
        }),
        onDone: [
          { guard: 'branched', target: 'branched', actions: 'returnBranched' },
          {
            guard: 'checkoutUnconfirmed',
            target: 'checkoutUnconfirmed',
            actions: 'returnCheckoutUnconfirmed',
          },
          { target: 'failed', actions: 'rememberMalformedOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    verifyContinuation: {
      id: 'verifyContinuation',
      description: 'Verifying explicit continuation on the attached branch without creating or switching.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'verifyContinuation',
          description: 'Verifying explicit continuation on the attached branch without creating or switching.',
        },
      },
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'verifyContinuation',
          sourceItem: 'branch-16',
          command: VERIFY_CONTINUATION_COMMAND,
          values: {
            branch: context.branch,
            'base-revision': context.baseRevision,
            'delivery-remote': context.deliveryRemote,
            'delivery-repository': context.deliveryRepository,
            'delivery-base': context.deliveryBase,
          },
          result: {
            continued: "The command exited with status zero.",
            checksRefused: "The command exited with a nonzero status.",
          },
        }),
        onDone: [
          { guard: 'continued', target: 'continued', actions: 'returnContinued' },
          {
            guard: 'continuationChecksRefused',
            target: 'continuationChecksFailed',
            actions: 'returnContinuationChecksFailed',
          },
          { target: 'failed', actions: 'rememberMalformedOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      description: "Waiting for Boss to answer the acting agent's question.",
      tags: ['playbook.parked'],
      meta: {
        playbook: {
          stateId: 'awaitBossReply',
          description: "Waiting for Boss to answer the acting agent's question.",
        },
      },
      on: {
        BOSS_REPLY: [
          ...resumableStates(['nameBranch']),
          { target: 'failed', actions: ['clearBossReplyContext', 'rememberInvalidReply'] },
        ],
        BOSS_INTENT: { guard: 'entryHasRequest', target: 'readHead', actions: 'startRequest' },
      },
    },
    failed: {
      id: 'failed',
      description: 'A step failed; waiting for Boss to give a request again.',
      tags: ['playbook.parked'],
      meta: {
        playbook: {
          stateId: 'failed',
          description: 'A step failed; waiting for Boss to give a request again.',
        },
      },
      on: {
        BOSS_INTENT: { guard: 'entryHasRequest', target: 'readHead', actions: 'startRequest' },
      },
    },
    branched: {
      id: 'branched',
      type: 'final',
      description: 'The new branch was created, attached and confirmed at the entry revision.',
      meta: {
        playbook: {
          stateId: 'branched',
          description: 'The new branch was created, attached and confirmed at the entry revision.',
          terminal: 'success',
        },
      },
    },
    continued: {
      id: 'continued',
      type: 'final',
      description: 'Continuation on the named existing branch was verified without creating or switching.',
      meta: {
        playbook: {
          stateId: 'continued',
          description: 'Continuation on the named existing branch was verified without creating or switching.',
          terminal: 'success',
        },
      },
    },
    refusedByCoder: {
      id: 'refusedByCoder',
      type: 'final',
      description: "Coder refused the request; Coder's complete report is returned.",
      meta: {
        playbook: {
          stateId: 'refusedByCoder',
          description: "Coder refused the request; Coder's complete report is returned.",
          terminal: 'failure',
        },
      },
    },
    newBranchChecksFailed: {
      id: 'newBranchChecksFailed',
      type: 'final',
      description: 'A new branch check failed; the new branch was refused without checkout.',
      meta: {
        playbook: {
          stateId: 'newBranchChecksFailed',
          description: 'A new branch check failed; the new branch was refused without checkout.',
          terminal: 'failure',
        },
      },
    },
    continuationChecksFailed: {
      id: 'continuationChecksFailed',
      type: 'final',
      description: 'A continuation check failed; continuation was refused without checkout.',
      meta: {
        playbook: {
          stateId: 'continuationChecksFailed',
          description: 'A continuation check failed; continuation was refused without checkout.',
          terminal: 'failure',
        },
      },
    },
    checkoutUnconfirmed: {
      id: 'checkoutUnconfirmed',
      type: 'final',
      description: 'The checkout step was unsuccessful; the branch is reported and checkout is unconfirmed.',
      meta: {
        playbook: {
          stateId: 'checkoutUnconfirmed',
          description: 'The checkout step was unsuccessful; the branch is reported and checkout is unconfirmed.',
          terminal: 'failure',
        },
      },
    },
  },
});
