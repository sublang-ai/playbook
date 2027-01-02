// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type RoleId = 'coder' | 'reviewer';

export type ResumableStateId = 'coderProposal' | 'reviewerProposal' | 'synthesis' | 'correcting';

export type InterruptTargetId = 'proposals' | 'synthesis';

export const concurrentRoleSets: readonly (readonly RoleId[])[] = [['coder', 'reviewer']];

export type BossQuestionAsker =
  | { readonly kind: 'captain' }
  | { readonly kind: 'role'; readonly roleId: string };

export type PendingBossQuestion = {
  readonly questionId: ResumableStateId;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: string;
  readonly asker: BossQuestionAsker;
  readonly question: string;
};

export type CompactError = {
  readonly name: string;
  readonly message: string;
};

export type RetainedError = {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
};

export type ReviewVerdict = 'clean' | 'ready-with-findings' | 'blocked';

export type ReviewAssessment = {
  readonly verdict: ReviewVerdict;
  readonly evaluatedRevision: string;
  readonly reviewerOutput: string;
};

// ---------------------------------------------------------------------------
// Machine input, events, output
// ---------------------------------------------------------------------------

export interface DecideInput {
  readonly callerTopic?: string | undefined;
}

export type DecideEvent =
  | { type: 'BOSS_INTENT'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: InterruptTargetId; bossIntent?: string }
  | { type: 'BOSS_REPLY'; questionId: ResumableStateId; answer: string };

export type DecideOutput =
  | {
      readonly status: 'complete';
      readonly decideCommit: string;
      readonly evaluatedRevision: string;
    }
  | {
      readonly status: 'ready-with-findings';
      readonly decideCommit: string;
      readonly evaluatedRevision: string;
      readonly reviewerOutput: string;
    }
  | {
      readonly status: 'review-blocked';
      readonly lastDecideCommit: string;
      readonly assessment: ReviewAssessment;
    }
  | {
      readonly status: 'review-failed';
      readonly lastDecideCommit: string;
      readonly reviewStatus: 'aborted' | 'error';
      readonly error?: CompactError;
    };

// ---------------------------------------------------------------------------
// Actor contracts
// ---------------------------------------------------------------------------

export interface PlayerInput {
  stateId: ResumableStateId;
  role: RoleId;
  sourceItem: string;
  prompt: string;
  result: Readonly<Record<string, string>>;
  callerTopic?: string;
  reviewerProposal?: string;
  checkResult?: string;
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
}

export type PlayerOutput =
  | { guard: 'proposed'; coderProposal: string }
  | { guard: 'proposed'; reviewerProposal: string }
  | { guard: 'synthesized'; coderOutput: string }
  | { guard: 'replied' }
  | { guard: 'needsBossReply'; question: string };

export interface ScriptInput {
  stateId: 'setup' | 'observing' | 'checking';
  sourceItem: string;
  command: string;
  values: Readonly<Record<string, string | undefined>>;
  result: Readonly<Record<string, string>>;
  keepStdout?: true;
}

export type ScriptOutput =
  | { guard: 'ready'; exitStatus: number; stdout: string }
  | { guard: 'observed'; exitStatus: number; stdout: string }
  | { guard: 'passed'; exitStatus: number; stdout: string }
  | { guard: 'refused'; exitStatus: number; stdout: string };

export interface PlaybookInput {
  stateId: 'reviewing';
  playbookId: string;
  text: string;
  sourceItem?: string;
}

export type PlaybookOutput = JsonValue | undefined;

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface DecideContext {
  callerTopic?: string | undefined;
  baseCommit?: string | undefined;
  observed?: string | undefined;
  before?: string | undefined;
  stagedCoderProposal?: string | undefined;
  stagedReviewerProposal?: string | undefined;
  coderProposal?: string | undefined;
  reviewerProposal?: string | undefined;
  coderOutput?: string | undefined;
  checkResult?: string | undefined;
  decideCommit?: string | undefined;
  corrected: boolean;
  terminalResult?: DecideOutput | undefined;
  pendingBossQuestions: Partial<Record<ResumableStateId, PendingBossQuestion>>;
  bossReplies: Partial<Record<ResumableStateId, string>>;
  lastError?: RetainedError | undefined;
}

// ---------------------------------------------------------------------------
// Static text
// ---------------------------------------------------------------------------

const NEEDS_BOSS_REPLY =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const SETUP_REFUSED = "The setup of the repository refused.";
const OBSERVATION_REFUSED =
  "The observation of the folder before the work refused.";
const CHECK_REFUSED_AGAIN =
  "The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.";

const SETUP_COMMAND = [
  "set -eu",
  "fail() { printf '%s\\n' \"$1\"; printf '%s\\n' \"$1\" >&2; exit 1; }",
  "command -v git >/dev/null || fail 'There is no git program to run, and this work needs Git.'",
  "# The repository is the one this folder is in, whatever the environment names.",
  "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
  "git() { command git -c core.hooksPath=/dev/null \"$@\"; }",
  "",
  "# The nearest folder, from this one up, that holds a .git, usable or not.",
  "marked() { [ -e \"$root/.git\" ] || [ -L \"$root/.git\" ]; }",
  "root=$(pwd -P)",
  "until marked || [ -z \"$root\" ]; do root=${root%/*}; done",
  "",
  "if marked; then",
  "  # Git passes by one it cannot use and takes the next one up.",
  "  top=$(git rev-parse --show-toplevel) && [ \"$top\" -ef \"${root:-/}\" ] ||",
  "    fail \"Git cannot use the repository at ${root:-/} as the worktree of this folder.\"",
  "elif git rev-parse --git-dir >/dev/null 2>&1; then",
  "  fail 'This folder is in a repository without a worktree.'",
  "else",
  "  entries=$(LC_ALL=C ls -Aq) || fail 'The files of this folder cannot be listed.'",
  "  [ -z \"$entries\" ] ||",
  "    fail 'This folder holds files and is in no Git repository, and this work needs one. If this is the folder for the work, run \"git init\" in it and list in .gitignore what Git is to leave alone, then retry. If it is not, start in the folder of your project.'",
  "  # An empty folder: a repository made here takes in nothing that was there before.",
  "  git init --quiet --template= || fail 'Git cannot make a repository here.'",
  "fi",
  "if ! commit=$(git rev-parse -q --verify 'HEAD^{commit}'); then",
  "  tree=$(git mktree </dev/null) &&",
  "    commit=$(git -c user.useConfigOnly=true commit-tree --no-gpg-sign -m 'Initialize worktree' \"$tree\") ||",
  "    fail 'Git cannot make the first commit. Does it have a name and an email to commit with?'",
  "  # The empty old value: only where nothing stands under the branch's name yet.",
  "  branch=$(git symbolic-ref HEAD) && git update-ref \"$branch\" \"$commit\" '' ||",
  "    fail 'HEAD names a commit that Git cannot read.'",
  "fi",
  "printf %s \"$commit\"",
].join('\n');

const OBSERVING_COMMAND = [
  "tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }",
  "trap 'rm -rf \"$tmp\"; exit 1' HUP INT TERM",
  "fail() { printf '%s\\n' \"$@\" >&2; exit 1; }",
  "(",
  "set -e",
  "# The repository is the one this folder is in, whatever the environment names.",
  "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
  "top=$(git rev-parse --show-toplevel)",
  "cd \"$top\"",
  "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'",
  "# The files as \"git add --all\" would stage them over HEAD, in an index of their own.",
  "export GIT_INDEX_FILE=\"$tmp/index\"",
  "git read-tree \"$head\"",
  "git add --all",
  "tree=$(git write-tree)",
  "printf %s \"$head $tree\"",
  ") 2>\"$tmp/said\"",
  "code=$?",
  "# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.",
  "cat \"$tmp/said\" >&2",
  "if [ $code = 0 ]; then :",
  "elif [ ! -s \"$tmp/said\" ]; then echo 'A command failed and did not say why: make room for temporary files.'",
  "elif [ \"$(wc -c <\"$tmp/said\")\" -le 8000 ]; then cat \"$tmp/said\"",
  "else echo '(and more)'; tail -c 8000 \"$tmp/said\" | LC_ALL=C sed 1d; fi",
  "rm -rf \"$tmp\"",
  "exit $code",
].join('\n');

const CHECKING_COMMAND = [
  "before='<before>'",
  "",
  "# The folder as it is now, taken as before the work.",
  "tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }",
  "trap 'rm -rf \"$tmp\"; exit 1' HUP INT TERM",
  "fail() { printf '%s\\n' \"$@\" >&2; exit 1; }",
  "(",
  "set -e",
  "# The repository is the one this folder is in, whatever the environment names.",
  "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
  "top=$(git rev-parse --show-toplevel)",
  "cd \"$top\"",
  "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'",
  "# Unquoted, to split the observation into its two words.",
  "set -f",
  "set -- $before",
  "[ $# = 2 ] && git cat-file -e \"$2^{tree}\" || fail 'The observation from before the work cannot be read: start the work anew.'",
  "# The files as \"git add --all\" would stage them over HEAD, in an index of their own.",
  "# A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.",
  "export GIT_INDEX_FILE=\"$tmp/index\"",
  "git diff-tree -r --no-renames --diff-filter=A \"$1\" \"$2\" >\"$tmp/raw\"",
  "LC_ALL=C sed 's/^:[0-7]* \\([0-7]*\\) [0-9a-f]* \\([0-9a-f]*\\) A/\\1 \\2/' \"$tmp/raw\" >\"$tmp/entries\"",
  "git update-index --add --index-info <\"$tmp/entries\"",
  "git read-tree \"$(git write-tree)\" \"$head\"",
  "git add --all",
  "tree=$(git write-tree)",
  "",
  "paths() { git -c core.quotePath=false diff-tree -r --no-renames --name-only \"$2\" \"$3\" >\"$tmp/raw\" && LC_ALL=C sort \"$tmp/raw\" >\"$tmp/$1\"; }",
  "paths was \"$1\" \"$2\"",
  "paths since \"$2\" \"$tree\"",
  "paths open \"$head\" \"$tree\"",
  "paths made \"$1\" \"$head\"",
  "# Lost: a file that was uncommitted before the work is not as it was, while HEAD holds of it what it held before the work.",
  "LC_ALL=C comm -12 \"$tmp/was\" \"$tmp/since\" >\"$tmp/changed\"",
  "LC_ALL=C comm -23 \"$tmp/changed\" \"$tmp/made\" >\"$tmp/lost\"",
  "# Left uncommitted: any other file that is uncommitted, unless it was so before the work and is as it was.",
  "LC_ALL=C comm -23 \"$tmp/was\" \"$tmp/since\" >\"$tmp/kept\"",
  "LC_ALL=C comm -23 \"$tmp/open\" \"$tmp/kept\" >\"$tmp/rest\"",
  "LC_ALL=C comm -23 \"$tmp/rest\" \"$tmp/lost\" >\"$tmp/left\"",
  "{",
  "  LC_ALL=C sed 's/^/Lost: /' \"$tmp/lost\"",
  "  LC_ALL=C sed 's/^/Left uncommitted: /' \"$tmp/left\"",
  "  [ \"$1\" != \"$head\" ] || echo 'There is no new commit.'",
  "  git merge-base --is-ancestor \"$1\" \"$head\" || echo \"HEAD does not descend from $1.\"",
  "  [ ! -s \"$tmp/lost\" ] || echo \"A lost file was uncommitted before the work and is not as it was, while HEAD holds of that file what it held before the work. Bring each back from the top folder of the worktree with \\\"git --literal-pathspecs restore --source=$2 --worktree --\\\" and the name of the file, written as it is on disk, or commit the file where the work builds on what it held.\"",
  "} >\"$tmp/wrong\"",
  "[ ! -s \"$tmp/wrong\" ] || fail \"$(cat \"$tmp/wrong\")\" \"Commit the work on top of $1 and leave nothing of it uncommitted.\"",
  "printf %s \"$head\"",
  ") 2>\"$tmp/said\"",
  "code=$?",
  "# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.",
  "cat \"$tmp/said\" >&2",
  "if [ $code = 0 ]; then :",
  "elif [ ! -s \"$tmp/said\" ]; then echo 'A command failed and did not say why: make room for temporary files.'",
  "elif [ \"$(wc -c <\"$tmp/said\")\" -le 8000 ]; then cat \"$tmp/said\"",
  "else echo '(and more)'; tail -c 8000 \"$tmp/said\" | LC_ALL=C sed 1d; fi",
  "rm -rf \"$tmp\"",
  "exit $code",
].join('\n');

const CODER_PROPOSAL_PROMPT = [
  "Propose a concise design and identify the necessary spec items or DRs.",
  "Choose the simplest design that reliably meets the request, and design nothing beyond it.",
  "If each caller or case needs its own exception, replace the underlying design and remove the exceptions.",
  "Consult @specs/map.md and @specs/meta.md as needed.",
  "Do not change any files.",
  "",
  "> Original topic: <caller-topic>",
].join('\n');

const REVIEWER_PROPOSAL_PROMPT = [
  "Propose a concise design and identify the necessary spec items or DRs.",
  "Choose the simplest design that reliably meets the request, and design nothing beyond it.",
  "If each caller or case needs its own exception, replace the underlying design and remove the exceptions.",
  "Consult @specs/map.md and @specs/meta.md as needed.",
  "Do not change any files.",
  "",
  "> Original topic: <caller-topic>",
].join('\n');

const SYNTHESIS_PROMPT = [
  "Synthesize your independent proposal with Reviewer's proposal below.",
  "Use the sound, essential parts to write only the DRs and spec items the topic requires.",
  "Choose the simplest design that reliably meets the request, and design nothing beyond it.",
  "If each caller or case needs its own exception, replace the underlying design and remove the exceptions.",
  "Follow @specs/meta.md and update @specs/map.md when needed.",
  "Do not change code or implement the design.",
  "What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted.",
  "",
  "Make one new commit following @specs/packages/git.md. Explain what changed and why, and identify the commit.",
  "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
  "Credit every AI that contributed to this commit: Coder <coder-llm> and Reviewer <reviewer-llm>, whose proposal it carries.",
  "",
  "> Original topic: <caller-topic>",
  "> Reviewer's independent proposal: <reviewer-proposal>",
].join('\n');

const CORRECTING_PROMPT = [
  "The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.",
  "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
  "",
  "> Reason: <check-result>",
].join('\n');

const REVIEW_REQUEST = [
  "Independently assess whether the decision meets the original intent, accounts for the supplied proposal and settles the choices the topic requires and no others.",
  "Apply any criteria and required checks in the original intent and assess readiness for its stated use, if supplied.",
  "",
  "> Original intent: <caller-topic>",
  "> Review scope: the decision in the commits after <base-commit> up to <check-result>, and the resulting repository state.",
  "> Coder's independent proposal: <coder-proposal>",
  "> Coder output: <coder-output>",
].join('\n');

// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainDataRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) return false;
  }
  return true;
}

function outputOf(event: unknown): unknown {
  return isRecord(event) ? event.output : undefined;
}

function errorOf(event: unknown): unknown {
  return isRecord(event) ? event.error : undefined;
}

/** The text an accepted player outcome carries in `field`, or undefined when the output is not that outcome. */
function acceptedText(event: unknown, guard: string, field: string): string | undefined {
  const output = outputOf(event);
  if (!isPlainDataRecord(output) || output.guard !== guard) return undefined;
  if (Object.keys(output).length !== 2 || !Object.hasOwn(output, field)) return undefined;
  const value = output[field];
  return typeof value === 'string' ? value : undefined;
}

function acceptedGuard(event: unknown, guard: string): boolean {
  const output = outputOf(event);
  return isPlainDataRecord(output) && Object.keys(output).length === 1 && output.guard === guard;
}

function askedQuestion(event: unknown): string | undefined {
  const question = acceptedText(event, 'needsBossReply', 'question');
  return nonblank(question) ? question : undefined;
}

/** The kept standard output of a script result with the named guard and a consistent exit status. */
function scriptStdout(event: unknown, guard: string, zeroExit: boolean): string | undefined {
  const output = outputOf(event);
  if (!isPlainDataRecord(output) || output.guard !== guard) return undefined;
  if (Object.keys(output).length !== 3) return undefined;
  const exitStatus = output.exitStatus;
  if (typeof exitStatus !== 'number' || !Number.isInteger(exitStatus) || exitStatus < 0) return undefined;
  if (zeroExit ? exitStatus !== 0 : exitStatus === 0) return undefined;
  return typeof output.stdout === 'string' ? output.stdout : undefined;
}

function retainedError(error: unknown): RetainedError {
  if (error instanceof Error) {
    const name = nonblank(error.name) ? error.name : 'Error';
    return typeof error.stack === 'string'
      ? { name, message: error.message, stack: error.stack }
      : { name, message: error.message };
  }
  return { name: 'Error', message: typeof error === 'string' ? error : 'Unknown error.' };
}

function compactError(error: unknown, fallbackName: string, fallbackMessage: string): CompactError {
  if (isRecord(error)) {
    return {
      name: nonblank(error.name) ? error.name : fallbackName,
      message: nonblank(error.message) ? error.message : fallbackMessage,
    };
  }
  return { name: fallbackName, message: fallbackMessage };
}

function without<T>(
  record: Partial<Record<ResumableStateId, T>>,
  id: ResumableStateId,
): Partial<Record<ResumableStateId, T>> {
  const next = { ...record };
  delete next[id];
  return next;
}

function pendingQuestion(
  stateId: ResumableStateId,
  sourceItem: string,
  roleId: RoleId,
  question: string,
): PendingBossQuestion {
  return {
    questionId: stateId,
    resumeStateId: stateId,
    sourceItem,
    asker: { kind: 'role', roleId },
    question,
  };
}

/** The pending question and reply of one working leaf, present only when both exist. */
function continuation(
  context: DecideContext,
  stateId: ResumableStateId,
): { pendingBossQuestion?: PendingBossQuestion; bossReply?: string } {
  const pendingBossQuestion = context.pendingBossQuestions[stateId];
  const bossReply = context.bossReplies[stateId];
  return pendingBossQuestion !== undefined && typeof bossReply === 'string'
    ? { pendingBossQuestion, bossReply }
    : {};
}

// ---------------------------------------------------------------------------
// Nested `review` call
// ---------------------------------------------------------------------------

const PLACEHOLDER = /<([a-z][a-z0-9-]*)>/g;

/**
 * Composes a nested call's text from its template in one pass: a quoted relay
 * line whose value is empty is omitted, a multi-line value is quoted line by
 * line, and inserted text is never read for placeholders again.
 */
function composeCallText(
  template: string,
  values: Readonly<Record<string, string | undefined>>,
): string {
  const lines: string[] = [];
  for (const line of template.split('\n')) {
    const relay = /^(> [^<]*)<([a-z][a-z0-9-]*)>$/.exec(line);
    const prefix = relay?.[1];
    const name = relay?.[2];
    const value = name === undefined ? undefined : values[name];
    if (prefix !== undefined && typeof value === 'string') {
      if (value === '') continue;
      const [first, ...rest] = value.split('\n');
      lines.push(`${prefix}${first ?? ''}`);
      for (const next of rest) lines.push(next.trim() === '' ? next : `> ${next}`);
      continue;
    }
    lines.push(line.replace(PLACEHOLDER, (token: string, key: string) => values[key] ?? token));
  }
  return lines.join('\n');
}

function reviewRequest(context: DecideContext): string {
  return composeCallText(REVIEW_REQUEST, {
    'caller-topic': context.callerTopic,
    'base-commit': context.baseCommit,
    'check-result': context.checkResult,
    'coder-proposal': context.coderProposal,
    'coder-output': context.coderOutput,
  });
}

/** Every value the `review` request relays is held. */
function canReview(context: DecideContext): boolean {
  return (
    nonblank(context.callerTopic) &&
    typeof context.baseCommit === 'string' &&
    typeof context.coderProposal === 'string' &&
    typeof context.coderOutput === 'string'
  );
}

const GIT_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The exact `{verdict,evaluatedRevision,reviewerOutput}` assessment, or undefined. */
function reviewAssessment(value: unknown): ReviewAssessment | undefined {
  if (!isPlainDataRecord(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 3) return undefined;
  const { verdict, evaluatedRevision, reviewerOutput } = value;
  if (verdict !== 'clean' && verdict !== 'ready-with-findings' && verdict !== 'blocked') return undefined;
  if (typeof evaluatedRevision !== 'string' || !GIT_OID.test(evaluatedRevision)) return undefined;
  if (!nonblank(reviewerOutput)) return undefined;
  return { verdict, evaluatedRevision, reviewerOutput };
}

function returnedVerdict(event: unknown): ReviewVerdict | undefined {
  return reviewAssessment(outputOf(event))?.verdict;
}

export function authoredChildResult(
  error: unknown,
  expectedPlaybookId: string,
): PlaybookCallResult | undefined {
  if (!(error instanceof Error)) return undefined;
  try {
    const result = validatePlaybookCallResult(
      (error as Error & { result?: unknown }).result,
      expectedPlaybookId,
    );
    return result.status !== 'ok' || result.terminal?.kind === 'failure' ? result : undefined;
  } catch {
    return undefined;
  }
}

/** The blocking assessment a `review` that ended at its own failure terminal returned, or undefined. */
function blockedAssessment(result: PlaybookCallResult | undefined): ReviewAssessment | undefined {
  if (result === undefined || result.status !== 'ok') return undefined;
  const assessment = reviewAssessment(result.output);
  return assessment !== undefined && assessment.verdict === 'blocked' ? assessment : undefined;
}

function reviewFailed(result: PlaybookCallResult, lastDecideCommit: string): DecideOutput {
  if (result.status === 'aborted') {
    return result.error === undefined
      ? { status: 'review-failed', lastDecideCommit, reviewStatus: 'aborted' }
      : {
          status: 'review-failed',
          lastDecideCommit,
          reviewStatus: 'aborted',
          error: compactError(result.error, 'AbortError', 'review was aborted.'),
        };
  }
  if (result.status === 'error') {
    return {
      status: 'review-failed',
      lastDecideCommit,
      reviewStatus: 'error',
      error: compactError(result.error, 'Error', 'review failed.'),
    };
  }
  return {
    status: 'review-failed',
    lastDecideCommit,
    reviewStatus: 'error',
    error: { name: 'ReviewFailed', message: 'review ended in an authored failure.' },
  };
}

function reviewOutputInvalid(lastDecideCommit: string): DecideOutput {
  return {
    status: 'review-failed',
    lastDecideCommit,
    reviewStatus: 'error',
    error: {
      name: 'InvalidReviewOutput',
      message:
        'review did not return the exact {verdict,evaluatedRevision,reviewerOutput} assessment with a full lowercase Git OID and a nonblank report.',
    },
  };
}

// ---------------------------------------------------------------------------
// Run lifecycle
// ---------------------------------------------------------------------------

function freshContext(callerTopic: string | undefined): DecideContext {
  return {
    ...(callerTopic === undefined ? {} : { callerTopic }),
    corrected: false,
    pendingBossQuestions: {},
    bossReplies: {},
  };
}

/** Everything a run produces after `<before>` is kept; a new call also clears what precedes it. */
const CLEARED_WORK = {
  stagedCoderProposal: undefined,
  stagedReviewerProposal: undefined,
  coderOutput: undefined,
  checkResult: undefined,
  decideCommit: undefined,
  corrected: false,
  terminalResult: undefined,
  lastError: undefined,
} as const;

function failure(name: string, message: string): {
  lastError: RetainedError;
  pendingBossQuestions: Partial<Record<ResumableStateId, PendingBossQuestion>>;
  bossReplies: Partial<Record<ResumableStateId, string>>;
} {
  return { lastError: { name, message }, pendingBossQuestions: {}, bossReplies: {} };
}

function malformed(stateId: string): ReturnType<typeof failure> {
  return failure('MalformedOutput', `The ${stateId} step returned no accepted outcome.`);
}

function actorFailure(event: unknown): ReturnType<typeof failure> {
  return { lastError: retainedError(errorOf(event)), pendingBossQuestions: {}, bossReplies: {} };
}

type TransitionArgs = { readonly context: DecideContext; readonly event: DecideEvent };

/** The typed context a Boss jump needs before it may enter its target. */
function canEnter(targetId: InterruptTargetId, context: DecideContext, bossIntent: unknown): boolean {
  if (typeof context.before !== 'string' || typeof context.baseCommit !== 'string') return false;
  if (targetId === 'proposals') return nonblank(bossIntent) || nonblank(context.callerTopic);
  return (
    nonblank(context.callerTopic) &&
    typeof context.coderProposal === 'string' &&
    typeof context.reviewerProposal === 'string'
  );
}

function bossInterrupts<const Ids extends readonly InterruptTargetId[]>(ids: Ids) {
  return ids.map((id) => ({
    guard: ({ context, event }: TransitionArgs): boolean =>
      event.type === 'BOSS_INTERRUPT' &&
      event.targetId === id &&
      canEnter(id, context, event.bossIntent),
    actions: 'applyBossInterrupt' as const,
    target: `#${id}` as const,
    reenter: true as const,
  }));
}

const restartWhileWaiting = {
  guard: ({ context, event }: TransitionArgs): boolean =>
    event.type === 'BOSS_INTENT' &&
    nonblank(event.bossIntent) &&
    canEnter('proposals', context, event.bossIntent) &&
    Object.values(context.pendingBossQuestions).some(
      question => question !== undefined && context.bossReplies[question.questionId] === undefined,
    ),
  actions: 'applyBossInterrupt',
  target: '#proposals',
  reenter: true,
} as const;

function answersPending(context: DecideContext, event: DecideEvent, id: ResumableStateId): boolean {
  const pending = context.pendingBossQuestions[id];
  const sourceItems = {
    coderProposal: 'decide-1', reviewerProposal: 'decide-2',
    synthesis: 'decide-3', correcting: 'decide-24',
  } as const;
  return (
    event.type === 'BOSS_REPLY' &&
    event.questionId === id &&
    nonblank(event.answer) &&
    (id !== 'correcting' || typeof context.checkResult === 'string') &&
    pending?.questionId === id &&
    pending.resumeStateId === id &&
    pending.sourceItem === sourceItems[id] &&
    pending.asker?.kind === 'role' &&
    pending.asker.roleId === (id === 'reviewerProposal' ? 'reviewer' : 'coder') &&
    nonblank(pending.question) &&
    context.bossReplies[id] === undefined
  );
}

function resumableStates<const Ids extends readonly ResumableStateId[]>(ids: Ids) {
  return ids.map((id) => ({
    guard: ({ context, event }: TransitionArgs): boolean => answersPending(context, event, id),
    actions: 'storeBossReply' as const,
    target: `#${id}` as const,
  }));
}

function decideOutput(context: DecideContext): DecideOutput {
  if (context.terminalResult === undefined) {
    throw new Error('decide reached a final state without a terminal result');
  }
  return context.terminalResult;
}

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------

export const decideMachine = setup({
  types: {
    context: {} as DecideContext,
    events: {} as DecideEvent,
    input: {} as DecideInput,
    output: {} as DecideOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
      throw new Error('playbook actor must be provided by the runner');
    }),
  },
  actions: {
    'playbook.deliveryMilestone': (_args, _params: JsonValue) => undefined,
    'playbook.acceptedOutcome': (
      _args,
      _params: { source: string; target: string; acceptedOutcome: string },
    ) => undefined,
    startCall: assign(({ context, event }) => ({
      ...CLEARED_WORK,
      callerTopic:
        event.type === 'BOSS_INTENT' && nonblank(event.bossIntent)
          ? event.bossIntent
          : context.callerTopic,
      baseCommit: undefined,
      observed: undefined,
      before: undefined,
      coderProposal: undefined,
      reviewerProposal: undefined,
      pendingBossQuestions: {},
      bossReplies: {},
    })),
    applyBossInterrupt: assign(({ context, event }) => {
      if (event.type !== 'BOSS_INTERRUPT' && event.type !== 'BOSS_INTENT') return {};
      if (event.type === 'BOSS_INTERRUPT' && event.targetId === 'synthesis') {
        return { ...CLEARED_WORK, pendingBossQuestions: {}, bossReplies: {} };
      }
      return {
        ...CLEARED_WORK,
        callerTopic: nonblank(event.bossIntent) ? event.bossIntent : context.callerTopic,
        coderProposal: undefined,
        reviewerProposal: undefined,
        pendingBossQuestions: {},
        bossReplies: {},
      };
    }),
    storeBossReply: assign(({ context, event }) =>
      event.type === 'BOSS_REPLY'
        ? { bossReplies: { ...context.bossReplies, [event.questionId]: event.answer } }
        : {},
    ),
    rejectBossReply: assign(() =>
      failure('InvalidBossReply', 'The Boss reply was empty or named no pending question.'),
    ),
    clearStagedProposals: assign(() => ({
      stagedCoderProposal: undefined,
      stagedReviewerProposal: undefined,
    })),
  },
}).createMachine({
  id: 'decide',
  description:
    'Settles a topic as DRs and spec items: independent proposals, a checked synthesis commit, then a review.',
  context: ({ input }) => freshContext(input?.callerTopic),
  initial: 'ready',
  output: ({ context }) => decideOutput(context),
  on: {
    BOSS_INTERRUPT: bossInterrupts(['proposals', 'synthesis']),
  },
  states: {
    ready: {
      id: 'ready',
      description: 'Waiting for the caller to give a topic.',
      tags: ['playbook.parked'],
      meta: {
        playbook: { stateId: 'ready', description: 'Waiting for the caller to give a topic.' },
      },
      on: {
        BOSS_INTENT: {
          guard: ({ context, event }) => nonblank(event.bossIntent) || nonblank(context.callerTopic),
          actions: 'startCall',
          target: 'setup',
        },
      },
    },

    setup: {
      id: 'setup',
      description: 'Making sure the folder has a repository with a commit.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'setup',
          description: 'Making sure the folder has a repository with a commit.',
        },
      },
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'setup',
          sourceItem: 'decide-21',
          command: SETUP_COMMAND,
          values: {},
          result: {
            ready: "The command exited with status zero. Output shall include `baseCommit: <standard output>`.",
            refused: "The command exited with a nonzero status. Output shall include `baseCommit: <standard output>`.",
          },
          keepStdout: true,
        }),
        onDone: [
          {
            guard: ({ event }) => scriptStdout(event, 'ready', true) !== undefined,
            actions: assign(({ event }) => ({ baseCommit: scriptStdout(event, 'ready', true) })),
            target: 'observing',
          },
          {
            guard: ({ event }) => scriptStdout(event, 'refused', false) !== undefined,
            actions: assign(({ event }) => {
              const baseCommit = scriptStdout(event, 'refused', false);
              return {
                ...failure('SetupRefused', SETUP_REFUSED + '\n' + baseCommit),
                baseCommit,
              };
            }),
            target: 'failed',
          },
          { actions: assign(() => malformed('setup')), target: 'failed' },
        ],
        onError: { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
      },
    },

    observing: {
      id: 'observing',
      description: 'Observing the folder before the work.',
      tags: ['playbook.busy'],
      meta: {
        playbook: { stateId: 'observing', description: 'Observing the folder before the work.' },
      },
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'observing',
          sourceItem: 'decide-22',
          command: OBSERVING_COMMAND,
          values: {},
          result: {
            observed: "The command exited with status zero. Output shall include `observed: <standard output>`.",
            refused: "The command exited with a nonzero status. Output shall include `observed: <standard output>`.",
          },
          keepStdout: true,
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              scriptStdout(event, 'observed', true) !== undefined && nonblank(context.callerTopic),
            actions: assign(({ event }) => {
              const observed = scriptStdout(event, 'observed', true);
              return { observed, before: observed };
            }),
            target: 'proposals',
          },
          {
            guard: ({ event }) => scriptStdout(event, 'refused', false) !== undefined,
            actions: assign(({ event }) => {
              const observed = scriptStdout(event, 'refused', false);
              return {
                ...failure('ObservationRefused', OBSERVATION_REFUSED + '\n' + observed),
                observed,
                before: undefined,
              };
            }),
            target: 'failed',
          },
          { actions: assign(() => malformed('observing')), target: 'failed' },
        ],
        onError: { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
      },
    },

    proposals: {
      id: 'proposals',
      type: 'parallel',
      description: 'Coder and Reviewer each propose a design independently.',
      meta: {
        playbook: {
          stateId: 'proposals',
          description: 'Coder and Reviewer each propose a design independently.',
        },
      },
      entry: 'clearStagedProposals',
      on: {
        BOSS_INTENT: restartWhileWaiting,
        BOSS_REPLY: { actions: 'rejectBossReply', target: '#failed' },
      },
      states: {
        coderProposalRegion: {
          id: 'coderProposalRegion',
          description: "Coder's independent proposal.",
          meta: {
            playbook: {
              stateId: 'coderProposalRegion',
              description: "Coder's independent proposal.",
            },
          },
          initial: 'coderProposal',
          states: {
            coderProposal: {
              id: 'coderProposal',
              description: 'Coder proposes a design for the topic.',
              tags: ['playbook.busy'],
              meta: {
                playbook: {
                  stateId: 'coderProposal',
                  description: 'Coder proposes a design for the topic.',
                  role: 'coder',
                },
              },
              invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                  stateId: 'coderProposal',
                  role: 'coder',
                  sourceItem: 'decide-1',
                  prompt: CODER_PROPOSAL_PROMPT,
                  result: {
                    proposed: "Coder gave a complete design proposal; only a complete design proposal qualifies, and a progress report, status update or promise does not. Output shall include `coderProposal: <verbatim final text>`.",
                    needsBossReply: NEEDS_BOSS_REPLY,
                  },
                  ...(typeof context.callerTopic === 'string'
                    ? { callerTopic: context.callerTopic }
                    : {}),
                  ...continuation(context, 'coderProposal'),
                }),
                onDone: [
                  {
                    guard: ({ context, event }) =>
                      acceptedText(event, 'proposed', 'coderProposal') !== undefined &&
                      typeof context.stagedReviewerProposal === 'string',
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'coderProposal',
                          target: 'synthesis',
                          acceptedOutcome: 'proposed',
                        },
                      },
                      assign(({ context, event }) => ({
                        stagedCoderProposal: acceptedText(event, 'proposed', 'coderProposal'),
                        pendingBossQuestions: without(context.pendingBossQuestions, 'coderProposal'),
                        bossReplies: without(context.bossReplies, 'coderProposal'),
                      })),
                    ],
                    target: 'coderProposalDone',
                  },
                  {
                    guard: ({ event }) =>
                      acceptedText(event, 'proposed', 'coderProposal') !== undefined,
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'coderProposal',
                          target: 'coderProposalDone',
                          acceptedOutcome: 'proposed',
                        },
                      },
                      assign(({ context, event }) => ({
                        stagedCoderProposal: acceptedText(event, 'proposed', 'coderProposal'),
                        pendingBossQuestions: without(context.pendingBossQuestions, 'coderProposal'),
                        bossReplies: without(context.bossReplies, 'coderProposal'),
                      })),
                    ],
                    target: 'coderProposalDone',
                  },
                  {
                    guard: ({ event }) => askedQuestion(event) !== undefined,
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'coderProposal',
                          target: 'coderProposalWait',
                          acceptedOutcome: 'needsBossReply',
                        },
                      },
                      assign(({ context, event }) => ({
                        pendingBossQuestions: {
                          ...context.pendingBossQuestions,
                          coderProposal: pendingQuestion(
                            'coderProposal',
                            'decide-1',
                            'coder',
                            askedQuestion(event) ?? '',
                          ),
                        },
                        bossReplies: without(context.bossReplies, 'coderProposal'),
                      })),
                    ],
                    target: 'coderProposalWait',
                  },
                  { actions: assign(() => malformed('coderProposal')), target: '#failed' },
                ],
                onError: { actions: assign(({ event }) => actorFailure(event)), target: '#failed' },
              },
            },
            coderProposalWait: {
              id: 'coderProposalWait',
              description: "Waiting for Boss to answer Coder's question about the proposal.",
              tags: ['playbook.parked'],
              meta: {
                playbook: {
                  stateId: 'coderProposalWait',
                  description: "Waiting for Boss to answer Coder's question about the proposal.",
                },
              },
              on: {
                BOSS_REPLY: {
                  guard: ({ context, event }) => answersPending(context, event, 'coderProposal'),
                  actions: 'storeBossReply',
                  target: 'coderProposal',
                },
              },
            },
            coderProposalDone: {
              id: 'coderProposalDone',
              type: 'final',
              description: "Coder's proposal is complete.",
              meta: {
                playbook: {
                  stateId: 'coderProposalDone',
                  description: "Coder's proposal is complete.",
                },
              },
            },
          },
        },
        reviewerProposalRegion: {
          id: 'reviewerProposalRegion',
          description: "Reviewer's independent proposal.",
          meta: {
            playbook: {
              stateId: 'reviewerProposalRegion',
              description: "Reviewer's independent proposal.",
            },
          },
          initial: 'reviewerProposal',
          states: {
            reviewerProposal: {
              id: 'reviewerProposal',
              description: 'Reviewer proposes a design for the topic.',
              tags: ['playbook.busy'],
              meta: {
                playbook: {
                  stateId: 'reviewerProposal',
                  description: 'Reviewer proposes a design for the topic.',
                  role: 'reviewer',
                },
              },
              invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                  stateId: 'reviewerProposal',
                  role: 'reviewer',
                  sourceItem: 'decide-2',
                  prompt: REVIEWER_PROPOSAL_PROMPT,
                  result: {
                    proposed: "Reviewer gave a complete design proposal; only a complete design proposal qualifies, and a progress report, status update or promise does not. Output shall include `reviewerProposal: <verbatim final text>`.",
                    needsBossReply: NEEDS_BOSS_REPLY,
                  },
                  ...(typeof context.callerTopic === 'string'
                    ? { callerTopic: context.callerTopic }
                    : {}),
                  ...continuation(context, 'reviewerProposal'),
                }),
                onDone: [
                  {
                    guard: ({ context, event }) =>
                      acceptedText(event, 'proposed', 'reviewerProposal') !== undefined &&
                      typeof context.stagedCoderProposal === 'string',
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'reviewerProposal',
                          target: 'synthesis',
                          acceptedOutcome: 'proposed',
                        },
                      },
                      assign(({ context, event }) => ({
                        stagedReviewerProposal: acceptedText(event, 'proposed', 'reviewerProposal'),
                        pendingBossQuestions: without(
                          context.pendingBossQuestions,
                          'reviewerProposal',
                        ),
                        bossReplies: without(context.bossReplies, 'reviewerProposal'),
                      })),
                    ],
                    target: 'reviewerProposalDone',
                  },
                  {
                    guard: ({ event }) =>
                      acceptedText(event, 'proposed', 'reviewerProposal') !== undefined,
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'reviewerProposal',
                          target: 'reviewerProposalDone',
                          acceptedOutcome: 'proposed',
                        },
                      },
                      assign(({ context, event }) => ({
                        stagedReviewerProposal: acceptedText(event, 'proposed', 'reviewerProposal'),
                        pendingBossQuestions: without(
                          context.pendingBossQuestions,
                          'reviewerProposal',
                        ),
                        bossReplies: without(context.bossReplies, 'reviewerProposal'),
                      })),
                    ],
                    target: 'reviewerProposalDone',
                  },
                  {
                    guard: ({ event }) => askedQuestion(event) !== undefined,
                    actions: [
                      {
                        type: 'playbook.acceptedOutcome',
                        params: {
                          source: 'reviewerProposal',
                          target: 'reviewerProposalWait',
                          acceptedOutcome: 'needsBossReply',
                        },
                      },
                      assign(({ context, event }) => ({
                        pendingBossQuestions: {
                          ...context.pendingBossQuestions,
                          reviewerProposal: pendingQuestion(
                            'reviewerProposal',
                            'decide-2',
                            'reviewer',
                            askedQuestion(event) ?? '',
                          ),
                        },
                        bossReplies: without(context.bossReplies, 'reviewerProposal'),
                      })),
                    ],
                    target: 'reviewerProposalWait',
                  },
                  { actions: assign(() => malformed('reviewerProposal')), target: '#failed' },
                ],
                onError: { actions: assign(({ event }) => actorFailure(event)), target: '#failed' },
              },
            },
            reviewerProposalWait: {
              id: 'reviewerProposalWait',
              description: "Waiting for Boss to answer Reviewer's question about the proposal.",
              tags: ['playbook.parked'],
              meta: {
                playbook: {
                  stateId: 'reviewerProposalWait',
                  description: "Waiting for Boss to answer Reviewer's question about the proposal.",
                },
              },
              on: {
                BOSS_REPLY: {
                  guard: ({ context, event }) => answersPending(context, event, 'reviewerProposal'),
                  actions: 'storeBossReply',
                  target: 'reviewerProposal',
                },
              },
            },
            reviewerProposalDone: {
              id: 'reviewerProposalDone',
              type: 'final',
              description: "Reviewer's proposal is complete.",
              meta: {
                playbook: {
                  stateId: 'reviewerProposalDone',
                  description: "Reviewer's proposal is complete.",
                },
              },
            },
          },
        },
      },
      onDone: [
        {
          guard: ({ context }) =>
            typeof context.stagedCoderProposal === 'string' &&
            typeof context.stagedReviewerProposal === 'string' &&
            typeof context.before === 'string' &&
            nonblank(context.callerTopic),
          actions: assign(({ context }) => ({
            coderProposal: context.stagedCoderProposal,
            reviewerProposal: context.stagedReviewerProposal,
            stagedCoderProposal: undefined,
            stagedReviewerProposal: undefined,
            pendingBossQuestions: {},
            bossReplies: {},
          })),
          target: 'synthesis',
        },
        {
          actions: assign(() =>
            failure('IncompleteProposals', 'The proposals ended without both proposals complete.'),
          ),
          target: 'failed',
        },
      ],
    },

    synthesis: {
      id: 'synthesis',
      description: 'Coder synthesizes both proposals into one new commit.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'synthesis',
          description: 'Coder synthesizes both proposals into one new commit.',
          role: 'coder',
        },
      },
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'synthesis',
          role: 'coder',
          sourceItem: 'decide-3',
          prompt: SYNTHESIS_PROMPT,
          result: {
            synthesized: "Coder completed the synthesis. Output shall include `coderOutput: <verbatim final text>`.",
            needsBossReply: NEEDS_BOSS_REPLY,
          },
          ...(typeof context.callerTopic === 'string' ? { callerTopic: context.callerTopic } : {}),
          ...(typeof context.reviewerProposal === 'string'
            ? { reviewerProposal: context.reviewerProposal }
            : {}),
          ...continuation(context, 'synthesis'),
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              acceptedText(event, 'synthesized', 'coderOutput') !== undefined &&
              typeof context.before === 'string',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'synthesis', target: 'checking', acceptedOutcome: 'synthesized' },
              },
              assign(({ context, event }) => ({
                coderOutput: acceptedText(event, 'synthesized', 'coderOutput'),
                corrected: false,
                pendingBossQuestions: without(context.pendingBossQuestions, 'synthesis'),
                bossReplies: without(context.bossReplies, 'synthesis'),
              })),
            ],
            target: 'checking',
          },
          {
            guard: ({ event }) => askedQuestion(event) !== undefined,
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'synthesis',
                  target: 'awaitBossReply',
                  acceptedOutcome: 'needsBossReply',
                },
              },
              assign(({ context, event }) => ({
                pendingBossQuestions: {
                  ...context.pendingBossQuestions,
                  synthesis: pendingQuestion(
                    'synthesis',
                    'decide-3',
                    'coder',
                    askedQuestion(event) ?? '',
                  ),
                },
                bossReplies: without(context.bossReplies, 'synthesis'),
              })),
            ],
            target: 'awaitBossReply',
          },
          { actions: assign(() => malformed('synthesis')), target: 'failed' },
        ],
        onError: { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
      },
    },

    checking: {
      id: 'checking',
      description: 'Checking that the work is committed.',
      tags: ['playbook.busy'],
      meta: {
        playbook: { stateId: 'checking', description: 'Checking that the work is committed.' },
      },
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checking',
          sourceItem: 'decide-23',
          command: CHECKING_COMMAND,
          values: { before: context.before },
          result: {
            passed: "The command exited with status zero. Output shall include `checkResult: <standard output>`.",
            refused: "The command exited with a nonzero status. Output shall include `checkResult: <standard output>`.",
          },
          keepStdout: true,
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              scriptStdout(event, 'passed', true) !== undefined && canReview(context),
            actions: assign(({ event }) => ({
              checkResult: scriptStdout(event, 'passed', true),
              decideCommit: scriptStdout(event, 'passed', true),
            })),
            target: 'reviewing',
          },
          {
            guard: ({ context, event }) =>
              scriptStdout(event, 'refused', false) !== undefined && !context.corrected,
            actions: assign(({ event }) => ({
              checkResult: scriptStdout(event, 'refused', false),
            })),
            target: 'correcting',
          },
          {
            guard: ({ context, event }) =>
              scriptStdout(event, 'refused', false) !== undefined && context.corrected,
            actions: assign(({ event }) => {
              const checkResult = scriptStdout(event, 'refused', false);
              return {
                ...failure('CheckRefusedAgain', CHECK_REFUSED_AGAIN + '\n' + checkResult),
                checkResult,
              };
            }),
            target: 'failed',
          },
          { actions: assign(() => malformed('checking')), target: 'failed' },
        ],
        onError: { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
      },
    },

    correcting: {
      id: 'correcting',
      description: 'Coder puts right what the check of the work refused.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'correcting',
          description: 'Coder puts right what the check of the work refused.',
          role: 'coder',
        },
      },
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'correcting',
          role: 'coder',
          sourceItem: 'decide-24',
          prompt: CORRECTING_PROMPT,
          result: {
            replied: "Coder replied, whatever the reply says, except for a question that suspends for Boss.",
            needsBossReply: NEEDS_BOSS_REPLY,
          },
          ...(typeof context.checkResult === 'string' ? { checkResult: context.checkResult } : {}),
          ...continuation(context, 'correcting'),
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              acceptedGuard(event, 'replied') && typeof context.before === 'string',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'correcting', target: 'checking', acceptedOutcome: 'replied' },
              },
              assign(({ context }) => ({
                corrected: true,
                pendingBossQuestions: without(context.pendingBossQuestions, 'correcting'),
                bossReplies: without(context.bossReplies, 'correcting'),
              })),
            ],
            target: 'checking',
          },
          {
            guard: ({ event }) => askedQuestion(event) !== undefined,
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'correcting',
                  target: 'awaitBossReply',
                  acceptedOutcome: 'needsBossReply',
                },
              },
              assign(({ context, event }) => ({
                pendingBossQuestions: {
                  ...context.pendingBossQuestions,
                  correcting: pendingQuestion(
                    'correcting',
                    'decide-24',
                    'coder',
                    askedQuestion(event) ?? '',
                  ),
                },
                bossReplies: without(context.bossReplies, 'correcting'),
              })),
            ],
            target: 'awaitBossReply',
          },
          { actions: assign(() => malformed('correcting')), target: 'failed' },
        ],
        onError: { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
      },
    },

    reviewing: {
      id: 'reviewing',
      description: 'Waiting for review to assess the decision.',
      tags: ['playbook.suspended'],
      meta: {
        playbook: { stateId: 'reviewing', description: 'Waiting for review to assess the decision.' },
      },
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'reviewing',
          sourceItem: 'decide-4',
          playbookId: 'review',
          text: reviewRequest(context),
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              returnedVerdict(event) === 'clean' && typeof context.decideCommit === 'string',
            actions: [
              assign(({ context, event }) => {
                const assessment = reviewAssessment(outputOf(event));
                return assessment === undefined || typeof context.decideCommit !== 'string'
                  ? {}
                  : {
                      terminalResult: {
                        status: 'complete' as const,
                        decideCommit: context.decideCommit,
                        evaluatedRevision: assessment.evaluatedRevision,
                      },
                      lastError: undefined,
                    };
              }),
              {
                type: 'playbook.deliveryMilestone',
                params: {
                  key: 'decide',
                  meaning: 'Reviewed decision committed',
                  complete: true,
                  identifiers: [{ name: 'evaluatedRevision', from: 'result', path: ['evaluatedRevision'] }],
                },
              },
            ],
            target: 'complete',
          },
          {
            guard: ({ context, event }) =>
              returnedVerdict(event) === 'ready-with-findings' &&
              typeof context.decideCommit === 'string',
            actions: [
              assign(({ context, event }) => {
                const assessment = reviewAssessment(outputOf(event));
                return assessment === undefined || typeof context.decideCommit !== 'string'
                  ? {}
                  : {
                      terminalResult: {
                        status: 'ready-with-findings' as const,
                        decideCommit: context.decideCommit,
                        evaluatedRevision: assessment.evaluatedRevision,
                        reviewerOutput: assessment.reviewerOutput,
                      },
                      lastError: undefined,
                    };
              }),
              {
                type: 'playbook.deliveryMilestone',
                params: {
                  key: 'decide',
                  meaning: 'Decision committed, review findings remain',
                  complete: true,
                  identifiers: [{ name: 'evaluatedRevision', from: 'result', path: ['evaluatedRevision'] }],
                },
              },
            ],
            target: 'readyWithFindings',
          },
          {
            guard: ({ context, event }) =>
              returnedVerdict(event) === 'blocked' && typeof context.decideCommit === 'string',
            actions: assign(({ context, event }) => {
              const assessment = reviewAssessment(outputOf(event));
              return assessment === undefined || typeof context.decideCommit !== 'string'
                ? {}
                : {
                    terminalResult: {
                      status: 'review-blocked' as const,
                      lastDecideCommit: context.decideCommit,
                      assessment,
                    },
                    lastError: undefined,
                  };
            }),
            target: 'reviewBlocked',
          },
          {
            guard: ({ context, event }) =>
              returnedVerdict(event) === undefined && typeof context.decideCommit === 'string',
            actions: assign(({ context }) =>
              typeof context.decideCommit !== 'string'
                ? {}
                : { terminalResult: reviewOutputInvalid(context.decideCommit), lastError: undefined },
            ),
            target: 'reviewFailed',
          },
          { actions: assign(() => malformed('reviewing')), target: 'failed' },
        ],
        onError: [
          {
            guard: ({ context, event }) =>
              blockedAssessment(authoredChildResult(errorOf(event), 'review')) !== undefined &&
              typeof context.decideCommit === 'string',
            actions: assign(({ context, event }) => {
              const assessment = blockedAssessment(authoredChildResult(errorOf(event), 'review'));
              return assessment === undefined || typeof context.decideCommit !== 'string'
                ? {}
                : {
                    terminalResult: {
                      status: 'review-blocked' as const,
                      lastDecideCommit: context.decideCommit,
                      assessment,
                    },
                    lastError: undefined,
                  };
            }),
            target: 'reviewBlocked',
          },
          {
            guard: ({ context, event }) =>
              authoredChildResult(errorOf(event), 'review') !== undefined &&
              typeof context.decideCommit === 'string',
            actions: assign(({ context, event }) => {
              const result = authoredChildResult(errorOf(event), 'review');
              return result === undefined || typeof context.decideCommit !== 'string'
                ? {}
                : { terminalResult: reviewFailed(result, context.decideCommit), lastError: undefined };
            }),
            target: 'reviewFailed',
          },
          { actions: assign(({ event }) => actorFailure(event)), target: 'failed' },
        ],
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
        BOSS_INTENT: restartWhileWaiting,
        BOSS_REPLY: [
          ...resumableStates(['synthesis', 'correcting']),
          { actions: 'rejectBossReply' as const, target: '#failed' as const },
        ],
      },
    },

    failed: {
      id: 'failed',
      description: 'Parked as failed; the reason is on the failed step.',
      tags: ['playbook.parked'],
      meta: {
        playbook: {
          stateId: 'failed',
          description: 'Parked as failed; the reason is on the failed step.',
        },
      },
      on: {
        BOSS_INTENT: {
          guard: ({ context, event }) => nonblank(event.bossIntent) || nonblank(context.callerTopic),
          actions: 'startCall',
          target: 'setup',
        },
      },
    },

    complete: {
      id: 'complete',
      type: 'final',
      description: 'The review found the decision clean; decide is complete.',
      meta: {
        playbook: {
          stateId: 'complete',
          description: 'The review found the decision clean; decide is complete.',
          terminal: 'success',
        },
      },
    },

    readyWithFindings: {
      id: 'readyWithFindings',
      type: 'final',
      description: 'The review found the decision ready with findings.',
      meta: {
        playbook: {
          stateId: 'readyWithFindings',
          description: 'The review found the decision ready with findings.',
          terminal: 'success',
        },
      },
    },

    reviewBlocked: {
      id: 'reviewBlocked',
      type: 'final',
      description: 'The review blocked the decision; decide returns the complete assessment.',
      meta: {
        playbook: {
          stateId: 'reviewBlocked',
          description: 'The review blocked the decision; decide returns the complete assessment.',
          terminal: 'failure',
        },
      },
    },

    reviewFailed: {
      id: 'reviewFailed',
      type: 'final',
      description: 'The review failed, was aborted or returned invalid output; no assessment was obtained.',
      meta: {
        playbook: {
          stateId: 'reviewFailed',
          description:
            'The review failed, was aborted or returned invalid output; no assessment was obtained.',
          terminal: 'failure',
        },
      },
    },
  },
});
