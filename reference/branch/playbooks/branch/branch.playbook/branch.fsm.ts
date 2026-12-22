// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

type ScriptStateId = 'checkNewBranch' | 'switchNewBranch' | 'checkContinuation';
type ScriptSourceItem = 'BRANCH-14' | 'BRANCH-15' | 'BRANCH-16';
export type BranchStateId = 'createBranch' | ScriptStateId;
export type BranchSourceItem = 'BRANCH-1' | ScriptSourceItem;

/**
 * Stable working-leaf ids that may suspend on a Boss question and be resumed
 * by `BOSS_REPLY`. The machine has at most one active player task, so the
 * scalar Boss-reply form applies.
 */
const RESUMABLE_STATE_IDS = ['createBranch'] as const;
export type ResumableStateId = (typeof RESUMABLE_STATE_IDS)[number];

/** JSON-safe normalization of a rejected invocation, retained for inspection. */
export type NormalizedError = {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
};

/** Question record raised by the suspended Coder working leaf. */
export type PendingBossQuestion = {
  readonly questionId: ResumableStateId;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: BranchSourceItem;
  readonly asker: { readonly kind: 'role'; readonly roleId: 'coder' };
  readonly question: string;
};

/** Typed input for the delegated `player` actor. */
export type PlayerInput = {
  readonly stateId: 'createBranch';
  readonly role: 'coder';
  readonly sourceItem: 'BRANCH-1';
  readonly prompt: string;
  readonly result: Readonly<Record<string, string>>;
  /** Backs the prompt's `<caller-input>` placeholder with the exact caller input. */
  readonly callerInput: string;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
};

type BranchEvidence = {
  readonly branch: string;
  readonly baseRevision: string;
  readonly issueSummary: string;
};

type NamingDecision = BranchEvidence & {
  readonly deliveryRemote: string;
  readonly deliveryRepository: string;
  readonly deliveryBase: string;
} & (
  | { readonly guard: 'newBranch'; readonly issueNumber: string | number }
  | { readonly guard: 'continueBranch' }
);

export type PlayerOutput =
  | NamingDecision
  | { readonly guard: 'refused'; readonly coderOutput: string }
  | { readonly guard: 'needsBossReply'; readonly question: string };

export type ScriptInput = {
  readonly stateId: ScriptStateId;
  readonly sourceItem: ScriptSourceItem;
  readonly command: string;
  readonly result: Readonly<Record<string, string>>;
};

export type ScriptOutput =
  | { readonly guard: 'nameAvailable'; readonly exitStatus: number }
  | { readonly guard: 'checksRefused'; readonly exitStatus: number }
  | { readonly guard: 'branched'; readonly exitStatus: number }
  | { readonly guard: 'checkoutUnconfirmed'; readonly exitStatus: number }
  | { readonly guard: 'continued'; readonly exitStatus: number };

type CheckFailure = 'new-branch-checks-failed' | 'continuation-checks-failed';

export type BranchPlaybookOutput =
  | ({ readonly status: 'branched' | 'continued' } & BranchEvidence)
  | { readonly status: 'refused'; readonly coderOutput: string }
  | { readonly status: 'refused'; readonly reason: CheckFailure }
  | { readonly status: 'checkout-unconfirmed'; readonly branch: string };

export type BranchInput = Readonly<Record<never, never>>;

export type BranchCompletion =
  | 'branched' | 'continued' | 'refused' | 'checksRefused' | 'checkoutUnconfirmed';

export type BranchContext = Partial<BranchEvidence> & {
  readonly callerInput?: string;
  readonly deliveryRemote?: string;
  readonly deliveryRepository?: string;
  readonly deliveryBase?: string;
  readonly issueNumber?: string;
  readonly reason?: CheckFailure;
  readonly coderOutput?: string;
  readonly completion?: BranchCompletion;
  readonly lastError?: NormalizedError;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
};

/** Typed Boss surfaces: the caller's entry event and the Boss reply. */
export type BranchEvent =
  | { readonly type: 'START_BRANCH'; readonly callerInput: string }
  | {
      readonly type: 'BOSS_REPLY';
      readonly answer: string;
      readonly questionId?: ResumableStateId;
    };

/** No parallel group in this playbook. */
export const concurrentRoleSets: readonly (readonly string[])[] = [];

const CREATE_BRANCH_PROMPT = [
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

const CREATE_BRANCH_RESULTS = {
  newBranch:
    "Coder proposes a fresh branch with a short kebab-case slug, prefixed by issue-N- for issue N. Output shall include `branch: <exact proposed name>`, `issueNumber: <nonnegative JSON safe integer or nonempty ASCII decimal digit string, 0 without an issue>`, `baseRevision: <entry revision from repository authority>`, `issueSummary: <concise issue and comment or request summary>`, `deliveryRemote: <Git remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch or :default when unspecified>`.",
  continueBranch:
    "Coder identifies an explicit request from Boss to continue on a named existing branch. A mention, a checkout or a collision alone is insufficient. Output shall include `branch: <exact name requested by Boss>`, `baseRevision: <entry revision from repository authority>`, `issueSummary: <concise issue and comment or request summary>`, `deliveryRemote: <Git remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch or :default when unspecified>`.",
  refused:
    "Coder reports the reason for refusal, such as a missing or unreadable issue or a conflicting destination. Output shall include `coderOutput: <verbatim final text>`.",
  needsBossReply:
    "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
} as const;

const COMMON = String.raw`const { spawnSync } = require("node:child_process");
const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);
function fail(reason) {
  console.error(reason);
  process.exit(1);
}
function run(tool, ...args) {
  const result = spawnSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0 || result.error) fail(tool + " " + args[0] + " failed");
  return result.stdout;
}
const git = (...args) => run("git", ...args);
const ref = "refs/heads/" + branch;
function checkHead() {
  if (git("rev-parse", "--verify", "HEAD^{commit}") !== revision + "\n") fail("HEAD changed");
}
checkHead();
git("check-ref-format", ref);
if (git("check-ref-format", "--branch", branch) !== branch + "\n") fail("Invalid branch name");
if (!/^[a-z0-9][a-z0-9.-]*\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) ||
    !remote || remote.startsWith("-") || !base) fail("Invalid destination");
const [host, owner, name] = repository.split("/");
const push = git("remote", "get-url", "--push", "--all", "--", remote).replace(/\n$/, "");
const urls = ["https://" + repository, "ssh://git@" + repository, "git@" + host + ":" + owner + "/" + name];
if (!urls.some(url => [url, url + ".git"].some(value => value.toLowerCase() === push.toLowerCase())))
  fail("Push destination mismatch");
run("gh", "auth", "status", "--hostname", host);
const repo = JSON.parse(run("gh", "repo", "view", repository, "--json", "nameWithOwner,defaultBranchRef"));
const target = repo.defaultBranchRef?.name;
if (typeof repo.nameWithOwner !== "string" || repo.nameWithOwner.toLowerCase() !== (owner + "/" + name).toLowerCase() ||
    typeof target !== "string" || !target.trim() || (base !== ":default" && base !== target))
  fail("Repository or default branch mismatch");`;

const FRESH = String.raw`if (!/^(0|[1-9][0-9]*)$/.test(issue) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(branch) ||
    (issue !== "0" && !branch.startsWith("issue-" + issue + "-"))) fail("Invalid new branch name");
if (git("for-each-ref", "--format=%(refname)", "--", ref) !== "") fail("Local branch already exists");
if (git("ls-remote", "--get-url", "--", push) !== push + "\n") fail("Push URL was redirected");
if (git("ls-remote", "--heads", "--", push, ref) !== "") fail("Remote branch already exists");
checkHead();`;

const CHECKOUT = String.raw`git("switch", "-c", branch);`;

const ATTACHED = String.raw`if (git("symbolic-ref", "--quiet", "HEAD") !== ref + "\n") fail("Named branch is not checked out");
checkHead();`;

const VERIFY = String.raw`if (branch === target) fail("Cannot continue on the default branch");`;

const SCRIPT_COMMANDS = {
  checkNewBranch: [
    "node -e '",
    COMMON, FRESH,
    "' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>' '<issue-number>'",
  ].join('\n'),
  switchNewBranch: [
    "node -e '",
    COMMON, FRESH, CHECKOUT, ATTACHED,
    "' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>' '<issue-number>'",
  ].join('\n'),
  checkContinuation: [
    "node -e '",
    COMMON, VERIFY, ATTACHED,
    "' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>'",
  ].join('\n'),
} as const;

const SCRIPT_RESULTS = {
  checkNewBranch: {
    nameAvailable: 'The command exited with status zero.',
    checksRefused: 'The command exited with a nonzero status.',
  },
  switchNewBranch: {
    branched: 'The command exited with status zero.',
    checkoutUnconfirmed: 'The command exited with a nonzero status.',
  },
  checkContinuation: {
    continued: 'The command exited with status zero.',
    checksRefused: 'The command exited with a nonzero status.',
  },
} as const;

function bindScript(
  template: string,
  values: Readonly<Record<string, string | undefined>>,
): string {
  return template.replace(/'<([^<>]+)>'/g, (word, key: string) => {
    const value = values[key];
    if (value === undefined) return word;
    if (value.includes('\0')) return "''";
    return "'" + value.replace(/'/g, "'\\''") + "'";
  });
}

function scriptInput(
  context: BranchContext,
  stateId: ScriptStateId,
  sourceItem: ScriptSourceItem,
): ScriptInput {
  return {
    stateId, sourceItem,
    command: bindScript(SCRIPT_COMMANDS[stateId], {
      branch: context.branch,
      'base-revision': context.baseRevision,
      'delivery-remote': context.deliveryRemote,
      'delivery-repository': context.deliveryRepository,
      'delivery-base': context.deliveryBase,
      'issue-number': context.issueNumber,
    }),
    result: SCRIPT_RESULTS[stateId],
  };
}

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a delivery request.',
  createBranch: 'Coder is naming the delivery branch and summarizing the request.',
  checkNewBranch: 'Checking the destination and local and remote branch availability.',
  switchNewBranch: 'Rechecking the destination and creating the new branch at the entry revision.',
  checkContinuation: 'Verifying the requested current branch and delivery destination.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed: 'Branch preparation stopped at a recoverable step.',
  branched: 'Created and checked out the new branch at the entry revision.',
  continued: 'Verified the named current branch for continuation without switching.',
  refused: "Coder refused branch preparation and returned the full reason.",
  checksRefused: 'Branch checks failed before checkout. See the script record for the failed check.',
  checkoutUnconfirmed: 'Could not confirm creation and checkout of the new branch. Check the worktree before retrying.',
} as const;

type DescribedStateId = keyof typeof STATE_DESCRIPTIONS;

function playbookMeta(stateId: DescribedStateId, role?: 'coder') {
  return {
    playbook: {
      stateId,
      description: STATE_DESCRIPTIONS[stateId],
      ...(role === undefined ? {} : { role }),
    },
  };
}

/** A final state also publishes whether its outcome is success or failure. */
function terminalMeta(
  stateId: DescribedStateId,
  terminal: 'success' | 'failure',
) {
  return {
    playbook: {
      stateId,
      description: STATE_DESCRIPTIONS[stateId],
      terminal,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIssueNumber(value: unknown): value is string | number {
  return typeof value === 'number'
    ? Number.isSafeInteger(value) && value >= 0
    : typeof value === 'string' && /^[0-9]+$/.test(value);
}

/**
 * Narrows an unknown event's `output` structurally to the declared `player`
 * contract. Output missing a field its guard requires narrows to `undefined`.
 */
function playerOutputOf(event: unknown): PlayerOutput | undefined {
  if (!isRecord(event) || !isRecord(event.output)) return undefined;
  const output = event.output;
  if (output.guard === 'refused' && isNonEmptyString(output.coderOutput)) {
    return { guard: 'refused', coderOutput: output.coderOutput };
  }
  if (output.guard === 'needsBossReply' && isNonEmptyString(output.question)) {
    return { guard: 'needsBossReply', question: output.question };
  }
  const { branch, issueSummary, baseRevision, deliveryRemote, deliveryRepository, deliveryBase } = output;
  if (!isNonEmptyString(branch) || !isNonEmptyString(issueSummary) ||
      !isNonEmptyString(baseRevision) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(baseRevision) ||
      !isNonEmptyString(deliveryRemote) || !isNonEmptyString(deliveryRepository) ||
      !isNonEmptyString(deliveryBase)) return undefined;
  const pins = { branch, issueSummary, baseRevision, deliveryRemote, deliveryRepository, deliveryBase };
  if (output.guard === 'newBranch' && isIssueNumber(output.issueNumber)) {
    return { guard: 'newBranch', ...pins, issueNumber: output.issueNumber };
  }
  if (output.guard === 'continueBranch') return { guard: 'continueBranch', ...pins };
  return undefined;
}

function scriptOutcome(event: unknown, guard: ScriptOutput['guard'], success: boolean) {
  if (!isRecord(event) || !isRecord(event.output)) return false;
  const output = event.output;
  return Object.keys(output).length === 2 && output.guard === guard &&
    typeof output.exitStatus === 'number' && Number.isInteger(output.exitStatus) &&
    (success ? output.exitStatus === 0 : output.exitStatus > 0);
}

/** Narrows an unknown event's `error` structurally to a JSON-safe record. */
function normalizedErrorOf(event: unknown): NormalizedError {
  const error = isRecord(event) ? event.error : undefined;
  if (error instanceof Error) {
    const name = error.name || 'Error';
    return typeof error.stack === 'string'
      ? { name, message: error.message, stack: error.stack }
      : { name, message: error.message };
  }
  if (isRecord(error)) {
    const name = typeof error.name === 'string' ? error.name : 'Error';
    const message =
      typeof error.message === 'string'
        ? error.message
        : 'actor rejected without a normalized error';
    return typeof error.stack === 'string'
      ? { name, message, stack: error.stack }
      : { name, message };
  }
  return {
    name: 'Error',
    message:
      typeof error === 'string'
        ? error
        : 'actor rejected without a normalized error',
  };
}

function isResumableStateId(value: string): value is ResumableStateId {
  return (RESUMABLE_STATE_IDS as readonly string[]).includes(value);
}

type ResumeTransition = {
  readonly guard: {
    readonly type: 'canResume';
    readonly params: { readonly stateId: ResumableStateId };
  };
  readonly target: `#${ResumableStateId}`;
  readonly reenter: true;
  readonly actions: 'acceptBossReply';
};

/** Builds one guarded `BOSS_REPLY` resume arm per registered working-leaf id. */
function resumableStates(
  ids: readonly ResumableStateId[],
): ResumeTransition[] {
  return ids.map((id) => ({
    guard: { type: 'canResume', params: { stateId: id } },
    target: `#${id}`,
    reenter: true,
    actions: 'acceptBossReply',
  }));
}

const machineSetup = setup({
  types: {} as {
    context: BranchContext;
    events: BranchEvent;
    input: BranchInput;
    output: BranchPlaybookOutput;
  },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
  },
  guards: {
    // The entry guard validates the text the current event supplies, before
    // the entry action copies it into context.
    givesRequest: ({ event }) =>
      event.type === 'START_BRANCH' && isNonEmptyString(event.callerInput),
    isNewBranch: ({ event }) => playerOutputOf(event)?.guard === 'newBranch',
    isContinueBranch: ({ event }) => playerOutputOf(event)?.guard === 'continueBranch',
    isNameAvailable: ({ event }) => scriptOutcome(event, 'nameAvailable', true),
    isChecksRefused: ({ event }) => scriptOutcome(event, 'checksRefused', false),
    isBranched: ({ event }) => scriptOutcome(event, 'branched', true),
    isCheckoutUnconfirmed: ({ event }) => scriptOutcome(event, 'checkoutUnconfirmed', false),
    isContinued: ({ event }) => scriptOutcome(event, 'continued', true),
    isRefused: ({ event }) => playerOutputOf(event)?.guard === 'refused',
    needsBossReply: (
      { event },
      params: { readonly stateId: ResumableStateId },
    ) =>
      playerOutputOf(event)?.guard === 'needsBossReply' &&
      isResumableStateId(params.stateId),
    canResume: (
      { context, event },
      params: { readonly stateId: ResumableStateId },
    ) => {
      if (event.type !== 'BOSS_REPLY' || !isNonEmptyString(event.answer)) {
        return false;
      }
      const pending = context.pendingBossQuestion;
      if (pending === undefined || pending.resumeStateId !== params.stateId) {
        return false;
      }
      return (
        event.questionId === undefined ||
        event.questionId === pending.questionId
      );
    },
  },
  actions: {
    'playbook.acceptedOutcome': (
      _args,
      _params: {
        readonly source: string;
        readonly target: string;
        readonly acceptedOutcome: string;
      },
    ) => undefined,
    startBranch: assign(({ event }): Partial<BranchContext> => {
      if (event.type !== 'START_BRANCH') return {};
      return {
        callerInput: event.callerInput,
        lastError: undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
        issueNumber: undefined,
        deliveryRemote: undefined,
        deliveryRepository: undefined,
        deliveryBase: undefined,
        branch: undefined,
        baseRevision: undefined,
        issueSummary: undefined,
      };
    }),
    rememberDecision: assign(({ event }): Partial<BranchContext> => {
      const output = playerOutputOf(event);
      if (output?.guard !== 'newBranch' && output?.guard !== 'continueBranch') return {};
      return {
        branch: output.branch,
        baseRevision: output.baseRevision,
        issueSummary: output.issueSummary,
        deliveryRemote: output.deliveryRemote,
        deliveryRepository: output.deliveryRepository,
        deliveryBase: output.deliveryBase,
        issueNumber: output.guard === 'newBranch'
          ? String(output.issueNumber).replace(/^0+(?=[0-9])/, '')
          : undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
      };
    }),
    rememberBranched: assign({ completion: 'branched' }),
    rememberContinued: assign({ completion: 'continued' }),
    rememberCheckoutUnconfirmed: assign({ completion: 'checkoutUnconfirmed' }),
    refuseNewBranch: assign({ completion: 'checksRefused', reason: 'new-branch-checks-failed' }),
    refuseContinuation: assign({ completion: 'checksRefused', reason: 'continuation-checks-failed' }),
    rememberRefused: assign(({ context, event }): Partial<BranchContext> => {
      const output = playerOutputOf(event);
      if (output?.guard !== 'refused') return {};
      return {
        coderOutput: output.coderOutput,
        completion: 'refused',
        ...(context.pendingBossQuestion === undefined
          ? {}
          : { pendingBossQuestion: undefined }),
        ...(context.bossReply === undefined ? {} : { bossReply: undefined }),
      };
    }),
    setPendingBossQuestion: assign(
      (
        { context, event },
        params: {
          readonly stateId: ResumableStateId;
          readonly sourceItem: BranchSourceItem;
        },
      ): Partial<BranchContext> => {
        const output = playerOutputOf(event);
        if (output?.guard !== 'needsBossReply') return {};
        return {
          pendingBossQuestion: {
            questionId: params.stateId,
            resumeStateId: params.stateId,
            sourceItem: params.sourceItem,
            asker: { kind: 'role', roleId: 'coder' },
            question: output.question,
          },
          ...(context.bossReply === undefined ? {} : { bossReply: undefined }),
        };
      },
    ),
    acceptBossReply: assign(({ event }): Partial<BranchContext> =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
    clearBossReplyContext: assign(({ context }): Partial<BranchContext> =>
      context.pendingBossQuestion === undefined &&
      context.bossReply === undefined
        ? {}
        : { pendingBossQuestion: undefined, bossReply: undefined },
    ),
    rememberActorError: assign(({ event }): Partial<BranchContext> => ({
      lastError: normalizedErrorOf(event),
    })),
    rememberMalformedScriptOutput: assign((): Partial<BranchContext> => ({
      lastError: {
        name: 'MalformedScriptOutput',
        message: 'Branch script returned an invalid exit status or guard.',
      },
    })),
    rememberMalformedPlayerOutput: assign((): Partial<BranchContext> => ({
      lastError: {
        name: 'MalformedPlayerOutput',
        message:
          'Coder result for BRANCH-1 did not satisfy a declared outcome of its result contract.',
      },
    })),
    rememberMalformedBossReply: assign((): Partial<BranchContext> => ({
      lastError: {
        name: 'MalformedBossReply',
        message:
          'BOSS_REPLY carried an empty answer or named no pending question.',
      },
    })),
  },
});

export const branchMachine = machineSetup.createMachine({
  id: 'branch',
  initial: 'ready',
  context: () => ({}),
  output: ({ context }): BranchPlaybookOutput => {
    if (context.completion === 'checksRefused' && context.reason) {
      return { status: 'refused', reason: context.reason };
    }
    if (context.completion === 'checkoutUnconfirmed' && context.branch) {
      return { status: 'checkout-unconfirmed', branch: context.branch };
    }
    if (context.completion === 'branched' || context.completion === 'continued') {
      if (
        !isNonEmptyString(context.branch) ||
        !isNonEmptyString(context.baseRevision) ||
        !isNonEmptyString(context.issueSummary)
      ) {
        throw new Error(
          'BRANCH reached branched without the exact branch name, base revision, and issue summary',
        );
      }
      return {
        status: context.completion,
        branch: context.branch,
        baseRevision: context.baseRevision,
        issueSummary: context.issueSummary,
      };
    }
    if (context.completion === 'refused') {
      if (!isNonEmptyString(context.coderOutput)) {
        throw new Error("BRANCH reached refused without Coder's complete result");
      }
      return { status: 'refused', coderOutput: context.coderOutput };
    }
    throw new Error('BRANCH reached a final state without a recorded completion');
  },
  states: {
    ready: {
      id: 'ready',
      description: STATE_DESCRIPTIONS.ready,
      meta: playbookMeta('ready'),
      tags: ['playbook.parked'],
      on: {
        START_BRANCH: {
          guard: 'givesRequest',
          target: 'createBranch',
          actions: 'startBranch',
        },
      },
    },
    createBranch: {
      id: 'createBranch',
      description: STATE_DESCRIPTIONS.createBranch,
      meta: playbookMeta('createBranch', 'coder'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'createBranch',
          role: 'coder',
          sourceItem: 'BRANCH-1',
          prompt: CREATE_BRANCH_PROMPT,
          result: CREATE_BRANCH_RESULTS,
          // Entry is guarded on a non-empty caller input, so this state is
          // never entered without it.
          callerInput: context.callerInput ?? '',
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: 'isNewBranch',
            target: 'checkNewBranch',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'createBranch',
                  target: 'checkNewBranch',
                  acceptedOutcome: 'newBranch',
                },
              },
              'rememberDecision',
            ],
          },
          {
            guard: 'isContinueBranch',
            target: 'checkContinuation',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'createBranch',
                  target: 'checkContinuation',
                  acceptedOutcome: 'continueBranch',
                },
              },
              'rememberDecision',
            ],
          },
          {
            guard: 'isRefused',
            target: 'refused',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'createBranch',
                  target: 'refused',
                  acceptedOutcome: 'refused',
                },
              },
              'rememberRefused',
            ],
          },
          {
            guard: {
              type: 'needsBossReply',
              params: { stateId: 'createBranch' },
            },
            target: 'awaitBossReply',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'createBranch',
                  target: 'awaitBossReply',
                  acceptedOutcome: 'needsBossReply',
                },
              },
              {
                type: 'setPendingBossQuestion',
                params: { stateId: 'createBranch', sourceItem: 'BRANCH-1' },
              },
            ],
          },
          {
            target: 'failed',
            actions: 'rememberMalformedPlayerOutput',
          },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    checkNewBranch: {
      id: 'checkNewBranch',
      description: STATE_DESCRIPTIONS.checkNewBranch,
      meta: playbookMeta('checkNewBranch'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'script',
        input: ({ context }) => scriptInput(context, 'checkNewBranch', 'BRANCH-14'),
        onDone: [
          { guard: 'isNameAvailable', target: 'switchNewBranch' },
          { guard: 'isChecksRefused', target: 'checksRefused', actions: 'refuseNewBranch' },
          { target: 'failed', actions: 'rememberMalformedScriptOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    switchNewBranch: {
      id: 'switchNewBranch',
      description: STATE_DESCRIPTIONS.switchNewBranch,
      meta: playbookMeta('switchNewBranch'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'script',
        input: ({ context }) => scriptInput(context, 'switchNewBranch', 'BRANCH-15'),
        onDone: [
          { guard: 'isBranched', target: 'branched', actions: 'rememberBranched' },
          { guard: 'isCheckoutUnconfirmed', target: 'checkoutUnconfirmed', actions: 'rememberCheckoutUnconfirmed' },
          { target: 'failed', actions: 'rememberMalformedScriptOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    checkContinuation: {
      id: 'checkContinuation',
      description: STATE_DESCRIPTIONS.checkContinuation,
      meta: playbookMeta('checkContinuation'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'script',
        input: ({ context }) => scriptInput(context, 'checkContinuation', 'BRANCH-16'),
        onDone: [
          { guard: 'isContinued', target: 'continued', actions: 'rememberContinued' },
          { guard: 'isChecksRefused', target: 'checksRefused', actions: 'refuseContinuation' },
          { target: 'failed', actions: 'rememberMalformedScriptOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberActorError' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      description: STATE_DESCRIPTIONS.awaitBossReply,
      meta: playbookMeta('awaitBossReply'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: [
          ...resumableStates(RESUMABLE_STATE_IDS),
          {
            target: 'failed',
            actions: ['rememberMalformedBossReply', 'clearBossReplyContext'],
          },
        ],
        START_BRANCH: {
          guard: 'givesRequest',
          target: 'createBranch',
          actions: 'startBranch',
        },
      },
    },
    failed: {
      id: 'failed',
      description: STATE_DESCRIPTIONS.failed,
      meta: playbookMeta('failed'),
      tags: ['playbook.parked'],
      on: {
        START_BRANCH: {
          guard: 'givesRequest',
          target: 'createBranch',
          actions: 'startBranch',
        },
      },
    },
    branched: {
      id: 'branched',
      description: STATE_DESCRIPTIONS.branched,
      meta: terminalMeta('branched', 'success'),
      type: 'final',
    },
    continued: {
      id: 'continued',
      description: STATE_DESCRIPTIONS.continued,
      meta: terminalMeta('continued', 'success'),
      type: 'final',
    },
    checksRefused: {
      id: 'checksRefused',
      description: STATE_DESCRIPTIONS.checksRefused,
      meta: terminalMeta('checksRefused', 'failure'),
      type: 'final',
    },
    checkoutUnconfirmed: {
      id: 'checkoutUnconfirmed',
      description: STATE_DESCRIPTIONS.checkoutUnconfirmed,
      meta: terminalMeta('checkoutUnconfirmed', 'failure'),
      type: 'final',
    },
    refused: {
      id: 'refused',
      description: STATE_DESCRIPTIONS.refused,
      meta: terminalMeta('refused', 'failure'),
      type: 'final',
    },
  },
});

export default branchMachine;
