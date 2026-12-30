// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

export type JsonValue =
    | null
    | boolean
    | number
    | string
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue };

export type ResumableStateId = 'firstPhase' | 'taskPhase' | 'correction';
export type JumpTargetId = 'firstPhase' | 'taskPhase';

export interface PendingBossQuestion {
    readonly questionId: string;
    readonly resumeStateId: string;
    readonly sourceItem: string;
    readonly asker: { readonly kind: 'captain' } | { readonly kind: 'role'; readonly roleId: string };
    readonly question: string;
}

export interface NormalizedMachineError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}

export interface CompactError {
    readonly name: string;
    readonly message: string;
}

export interface CodeMachineInput {
    readonly runResults?: string;
}

export type CodeOutput =
    | {
          readonly status: 'complete';
          readonly lastCodeCommit: string;
          readonly finalEvaluatedRevision: string;
          readonly allReviewsPassed: true;
      }
    | {
          readonly status: 'ready-with-findings';
          readonly lastCodeCommit: string;
          readonly finalEvaluatedRevision: string;
          readonly reviewerOutput: string;
      }
    | {
          readonly status: 'review-blocked';
          readonly lastCodeCommit: string;
          readonly assessment: JsonValue;
      }
    | {
          readonly status: 'review-failed';
          readonly lastCodeCommit: string;
          readonly error: CompactError;
      };

export interface CodeContext {
    runResults: string;
    callerInput?: string | undefined;
    baseCommit?: string | undefined;
    observed?: string | undefined;
    before?: string | undefined;
    irNumber?: string | undefined;
    irTask?: string | undefined;
    coderOutput?: string | undefined;
    checkResult?: string | undefined;
    correctionSent: boolean;
    pendingBossQuestion?: PendingBossQuestion | undefined;
    bossReply?: string | undefined;
    terminalOutput?: CodeOutput | undefined;
    lastError?: NormalizedMachineError | undefined;
}

export type CodeEvent =
    | { type: 'BOSS_INTENT'; bossIntent: string }
    | { type: 'BOSS_INTERRUPT'; targetId: JumpTargetId }
    | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export interface PlayerInput {
    readonly stateId: ResumableStateId;
    readonly role: 'coder';
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly callerInput?: string;
    readonly runResults?: string;
    readonly irNumber?: string;
    readonly checkResult?: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}

export type PlayerOutput =
    | { readonly guard: 'directImplementation'; readonly coderOutput: string }
    | { readonly guard: 'newIr'; readonly irNumber: string | number }
    | { readonly guard: 'moreTasks'; readonly irNumber: string | number; readonly irTask: string | number }
    | {
          readonly guard: 'finalTask';
          readonly coderOutput: string;
          readonly irNumber: string | number;
          readonly irTask: string | number;
      }
    | { readonly guard: 'replied' }
    | { readonly guard: 'needsBossReply'; readonly question: string };

export interface ScriptInput {
    readonly stateId: string;
    readonly sourceItem: string;
    readonly command: string;
    readonly values: Readonly<Record<string, string | undefined>>;
    readonly result: Readonly<Record<string, string>>;
    readonly keepStdout?: true;
}

export type ScriptOutput =
    | { readonly guard: 'ready'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'observed'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'passed'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'refused'; readonly exitStatus: number; readonly stdout: string };

export interface PlaybookInput {
    readonly stateId: string;
    readonly playbookId: string;
    readonly text: string;
    readonly sourceItem?: string;
}

export type PlaybookOutput = JsonValue | undefined;

export const concurrentRoleSets: readonly (readonly string[])[] = [];

const NEEDS_BOSS_REPLY =
    "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const REVIEW_PLAYBOOK_ID = 'review';

const SETUP_REFUSED_REPORT = "The setup of the repository refused.";
const OBSERVE_REFUSED_REPORT = "The observation of the folder before the work refused.";
const CHECK_REFUSED_AGAIN_REPORT = "The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.";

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

const OBSERVE_COMMAND = [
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

const CHECK_COMMAND = [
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

const FIRST_PHASE_PROMPT = [
    "First determine whether the request starts a new change intent or continues an existing IR with unfinished work.",
    "If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.",
    "",
    "Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.",
    "Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision.",
    "",
    "For a new change, create an IR whenever the request requires one, even for a single task. Otherwise implement a one-commit change directly and create an IR for a larger change.",
    "When creating an IR, add it under @specs/intents, use the fewest tasks the request needs, size each to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.",
    "For a direct change, update the affected specs and keep @specs/map.md accurate.",
    "Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.",
    "",
    "Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.",
    "",
    "Read the identified IR when implementing an IR task. Implement exactly its next unfinished task within the request, in IR order, including corresponding tests or specs, and mark progress and deliverables as applicable.",
    "Without a task limit, the request covers all unfinished tasks. The final IR task for this run is the last requested task.",
    "In ordinary prose, identify the task you implemented and name the next unfinished requested task or state that all requested tasks are complete.",
    "Name any tasks left for later requests separately. Leave those tasks and the IR open.",
    "Report pending review, owner acceptance and later milestones separately. They count as unfinished work only when assigned to a remaining requested task.",
    "",
    "The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.",
    "Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.",
    "What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.",
    "",
    "In a new IR, record the requested obligations and their task assignments. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.",
    "",
    "For a direct change, run the applicable checks or explain why none applies. For the final IR task, check every acceptance criterion and execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.",
    "If an IR criterion or test depends on a deferred task and the request does not require it, report it as pending with that task in the final commit and your final output.",
    "In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.",
    "Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.",
    "Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.",
    "If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.",
    "Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.",
    "After the answer allows completion, make exactly one phase-owned commit.",
    "When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.",
    "Make the commit message explain concisely what changed and why, including relevant verification.",
    "Identify every new commit you make.",
    "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
    "Credit every AI that contributed to this commit: Coder <coder-llm>.",
    "",
    "> Original request: <caller-input>",
    "> Run results: <run-results>",
].join('\n');

const TASK_PHASE_PROMPT = [
    "Read the identified IR when implementing an IR task. Implement exactly its next unfinished task within the request, in IR order, including corresponding tests or specs, and mark progress and deliverables as applicable.",
    "Without a task limit, the request covers all unfinished tasks. The final IR task for this run is the last requested task.",
    "In ordinary prose, identify the task you implemented and name the next unfinished requested task or state that all requested tasks are complete.",
    "Name any tasks left for later requests separately. Leave those tasks and the IR open.",
    "Report pending review, owner acceptance and later milestones separately. They count as unfinished work only when assigned to a remaining requested task.",
    "",
    "The earlier phases of this request await the one REVIEW after the last requested task. Do not ask Boss to review or approve them.",
    "",
    "The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.",
    "Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.",
    "What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.",
    "",
    "In a new IR, record the requested obligations and their task assignments. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.",
    "",
    "For a direct change, run the applicable checks or explain why none applies. For the final IR task, check every acceptance criterion and execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.",
    "If an IR criterion or test depends on a deferred task and the request does not require it, report it as pending with that task in the final commit and your final output.",
    "In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.",
    "Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.",
    "Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.",
    "If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.",
    "Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.",
    "After the answer allows completion, make exactly one phase-owned commit.",
    "When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.",
    "Make the commit message explain concisely what changed and why, including relevant verification.",
    "Identify every new commit you make.",
    "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
    "Credit every AI that contributed to this commit: Coder <coder-llm>.",
    "",
    "> Original request: <caller-input>",
    "> IR number: <ir-number>",
    "> Run results: <run-results>",
].join('\n');

const CORRECTION_PROMPT = [
    "The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.",
    "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
    "",
    "> Reason: <check-result>",
].join('\n');

const REVIEW_INSTRUCTIONS = [
    "Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.",
    "Check that deferred tasks and their IR remain open. Exclude a pending IR criterion or test only if the report names the deferred task it depends on and the request does not require the criterion or test.",
    "Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.",
    "When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.",
    "Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonblank(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

function actorOutput(event: unknown): Record<string, unknown> | undefined {
    if (!isRecord(event)) return undefined;
    const output = event.output;
    return isRecord(output) ? output : undefined;
}

function actorError(event: unknown): unknown {
    return isRecord(event) ? event.error : undefined;
}

function hasGuard(event: unknown, guard: string): Record<string, unknown> | undefined {
    const output = actorOutput(event);
    return output !== undefined && output.guard === guard ? output : undefined;
}

function normalizeIrNumber(value: unknown): string | undefined {
    if (nonblank(value)) return value;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
        return String(value).padStart(3, '0');
    }
    return undefined;
}

function normalizeIrTask(value: unknown): string | undefined {
    if (nonblank(value)) return value;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
    return undefined;
}

function scriptExit(event: unknown, guard: string, zero: boolean): Record<string, unknown> | undefined {
    const output = hasGuard(event, guard);
    if (output === undefined) return undefined;
    const status = output.exitStatus;
    if (typeof status !== 'number' || !Number.isInteger(status) || status < 0) return undefined;
    return (status === 0) === zero ? output : undefined;
}

function keptStdout(event: unknown, guard: string, zero: boolean): string | undefined {
    const output = scriptExit(event, guard, zero);
    return output !== undefined && typeof output.stdout === 'string' ? output.stdout : undefined;
}

function coderOutputOf(event: unknown, guard: string): string | undefined {
    const output = hasGuard(event, guard);
    return output !== undefined && typeof output.coderOutput === 'string' ? output.coderOutput : undefined;
}

function questionOf(event: unknown): string | undefined {
    const output = hasGuard(event, 'needsBossReply');
    return output !== undefined && nonblank(output.question) ? output.question : undefined;
}

interface ReviewAssessment {
    readonly verdict: string;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
}

const GIT_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function reviewAssessment(event: unknown): ReviewAssessment | undefined {
    const output = actorOutput(event);
    if (output === undefined) return undefined;
    const prototype: unknown = Object.getPrototypeOf(output);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const keys = Reflect.ownKeys(output);
    if (keys.length !== 3) return undefined;
    for (const key of ['verdict', 'evaluatedRevision', 'reviewerOutput']) {
        const descriptor = Object.getOwnPropertyDescriptor(output, key);
        if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) return undefined;
    }
    const { verdict, evaluatedRevision, reviewerOutput } = output;
    if (typeof verdict !== 'string') return undefined;
    if (typeof evaluatedRevision !== 'string' || !GIT_OID.test(evaluatedRevision)) return undefined;
    if (!nonblank(reviewerOutput)) return undefined;
    return { verdict, evaluatedRevision, reviewerOutput };
}

function reviewVerdict(event: unknown, verdict: string): ReviewAssessment | undefined {
    const assessment = reviewAssessment(event);
    return assessment !== undefined && assessment.verdict === verdict ? assessment : undefined;
}

export function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined {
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

function compactChildError(result: PlaybookCallResult): CompactError {
    if (result.status === 'ok') {
        return { name: 'ReviewFailed', message: 'Playbook review ended at its authored failure terminal.' };
    }
    const error: unknown = result.error;
    if (isRecord(error) && typeof error.name === 'string' && typeof error.message === 'string') {
        return { name: error.name, message: error.message };
    }
    return result.status === 'aborted'
        ? { name: 'ReviewAborted', message: 'Playbook review was aborted.' }
        : { name: 'ReviewError', message: 'Playbook review failed.' };
}

function invalidReviewError(event: unknown): CompactError {
    return reviewAssessment(event) === undefined
        ? { name: 'InvalidReviewResult', message: 'Playbook review returned an invalid record.' }
        : { name: 'UnknownReviewVerdict', message: 'Playbook review returned an unknown verdict.' };
}

function normalizeError(error: unknown): NormalizedMachineError {
    if (error instanceof Error) {
        return typeof error.stack === 'string'
            ? { name: error.name, message: error.message, stack: error.stack }
            : { name: error.name, message: error.message };
    }
    return { name: 'Error', message: typeof error === 'string' ? error : 'Unknown actor error.' };
}

function quotedRelay(line: string): string[] {
    return line.split('\n').map((part, index) => (index === 0 ? part : `> ${part}`));
}

function composeReviewText(context: CodeContext): string {
    const lines: string[] = [...REVIEW_INSTRUCTIONS];
    const relays: string[] = [];
    if (typeof context.callerInput === 'string' && context.callerInput !== '') {
        relays.push(...quotedRelay(`> Original intent: ${context.callerInput}`));
    }
    if (typeof context.baseCommit === 'string' && typeof context.checkResult === 'string') {
        relays.push(
            ...quotedRelay(
                `> Review scope: all requested work, including the commits after ${context.baseCommit} up to ${context.checkResult}, and the resulting repository state.`,
            ),
        );
    }
    if (typeof context.coderOutput === 'string' && context.coderOutput !== '') {
        relays.push(...quotedRelay(`> Coder output: ${context.coderOutput}`));
    }
    if (relays.length > 0) lines.push('', ...relays);
    if (typeof context.irNumber === 'string' && context.irNumber !== '') {
        lines.push('', ...quotedRelay(`> IR number: ${context.irNumber}`));
    }
    return lines.join('\n');
}

function continuation(
    context: CodeContext,
    stateId: ResumableStateId,
): { pendingBossQuestion?: PendingBossQuestion; bossReply?: string } {
    const question = context.pendingBossQuestion;
    return question !== undefined && question.resumeStateId === stateId && typeof context.bossReply === 'string'
        ? { pendingBossQuestion: question, bossReply: context.bossReply }
        : {};
}

function bossInterrupts(ids: readonly JumpTargetId[]) {
    return ids.map((id) => ({
        guard: { type: 'canJumpTo' as const, params: { targetId: id } },
        target: `#${id}`,
        reenter: true,
        actions: 'prepareJump' as const,
    }));
}

function resumableStates(ids: readonly ResumableStateId[]) {
    return ids.map((id) => ({
        guard: { type: 'canResume' as const, params: { stateId: id } },
        target: `#${id}`,
        actions: 'acceptBossReply' as const,
    }));
}

const machineSetup = setup({
    types: {} as {
        context: CodeContext;
        events: CodeEvent;
        input: CodeMachineInput;
        output: CodeOutput;
    },
    actors: {
        player: fromPromise<PlayerOutput, PlayerInput>(async () => {
            throw new Error('player actor must be provided by the runner');
        }),
        playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
            throw new Error('playbook actor must be provided by the runner');
        }),
        script: fromPromise<ScriptOutput, ScriptInput>(async () => {
            throw new Error('script actor must be provided by the runner');
        }),
    },
    guards: {
        validIntent: ({ event }) => event.type === 'BOSS_INTENT' && nonblank(event.bossIntent),
        canJumpTo: ({ context, event }, params: { targetId: JumpTargetId }) =>
            event.type === 'BOSS_INTERRUPT' &&
            event.targetId === params.targetId &&
            typeof context.before === 'string' &&
            nonblank(context.callerInput) &&
            (params.targetId !== 'taskPhase' || nonblank(context.irNumber)),
        canResume: ({ context, event }, params: { stateId: ResumableStateId }) => {
            const question = context.pendingBossQuestion;
            return (
                event.type === 'BOSS_REPLY' &&
                nonblank(event.answer) &&
                question != null &&
                question.questionId === params.stateId &&
                question.sourceItem === ({ firstPhase: 'code-1', taskPhase: 'code-2', correction: 'code-41' })[params.stateId] &&
                question.asker?.kind === 'role' &&
                question.asker.roleId === 'coder' &&
                nonblank(question.question) &&
                question.resumeStateId === params.stateId &&
                (event.questionId === undefined || event.questionId === question.questionId) &&
                typeof context.before === 'string' &&
                nonblank(context.callerInput) &&
                (params.stateId !== 'taskPhase' || nonblank(context.irNumber)) &&
                (params.stateId !== 'correction' || typeof context.checkResult === 'string')
            );
        },
        setupReady: ({ event }) => keptStdout(event, 'ready', true) !== undefined,
        setupRefused: ({ event }) => keptStdout(event, 'refused', false) !== undefined,
        observed: ({ context, event }) =>
            keptStdout(event, 'observed', true) !== undefined && nonblank(context.callerInput),
        observeRefused: ({ event }) => keptStdout(event, 'refused', false) !== undefined,
        directImplementation: ({ context, event }) =>
            coderOutputOf(event, 'directImplementation') !== undefined && typeof context.before === 'string',
        newIr: ({ context, event }) =>
            normalizeIrNumber(hasGuard(event, 'newIr')?.irNumber) !== undefined && nonblank(context.callerInput),
        moreTasks: ({ context, event }) => {
            const output = hasGuard(event, 'moreTasks');
            return (
                normalizeIrNumber(output?.irNumber) !== undefined &&
                normalizeIrTask(output?.irTask) !== undefined &&
                nonblank(context.callerInput)
            );
        },
        finalTask: ({ context, event }) => {
            const output = hasGuard(event, 'finalTask');
            return (
                coderOutputOf(event, 'finalTask') !== undefined &&
                normalizeIrNumber(output?.irNumber) !== undefined &&
                normalizeIrTask(output?.irTask) !== undefined &&
                typeof context.before === 'string'
            );
        },
        asksBoss: ({ event }) => questionOf(event) !== undefined,
        replied: ({ context, event }) => hasGuard(event, 'replied') !== undefined && typeof context.before === 'string',
        checkPassed: ({ context, event }) =>
            keptStdout(event, 'passed', true) !== undefined &&
            typeof context.baseCommit === 'string' &&
            typeof context.coderOutput === 'string' &&
            nonblank(context.callerInput),
        checkRefusedFirst: ({ context, event }) =>
            keptStdout(event, 'refused', false) !== undefined && !context.correctionSent,
        checkRefusedAgain: ({ context, event }) =>
            keptStdout(event, 'refused', false) !== undefined && context.correctionSent,
        reviewClean: ({ context, event }) =>
            reviewVerdict(event, 'clean') !== undefined && typeof context.checkResult === 'string',
        reviewReadyWithFindings: ({ context, event }) =>
            reviewVerdict(event, 'ready-with-findings') !== undefined && typeof context.checkResult === 'string',
        reviewBlocked: ({ context, event }) =>
            reviewVerdict(event, 'blocked') !== undefined && typeof context.checkResult === 'string',
        reviewInvalid: ({ context }) => typeof context.checkResult === 'string',
        reviewAuthoredFailure: ({ context, event }) =>
            authoredChildResult(actorError(event), REVIEW_PLAYBOOK_ID) !== undefined &&
            typeof context.checkResult === 'string',
    },
    actions: {
        'playbook.deliveryMilestone': (_args, _params: JsonValue) => undefined,
        'playbook.acceptedOutcome': (
            _args,
            _params: { source: string; target: string; acceptedOutcome: string },
        ) => undefined,
        startRequest: assign(({ context, event }) => ({
            callerInput: event.type === 'BOSS_INTENT' ? event.bossIntent : context.callerInput,
            baseCommit: undefined,
            observed: undefined,
            before: undefined,
            irNumber: undefined,
            irTask: undefined,
            coderOutput: undefined,
            checkResult: undefined,
            correctionSent: false,
            pendingBossQuestion: undefined,
            bossReply: undefined,
            terminalOutput: undefined,
            lastError: undefined,
        })),
        prepareJump: assign(() => ({
            pendingBossQuestion: undefined,
            bossReply: undefined,
            lastError: undefined,
        })),
        acceptBossReply: assign(({ context, event }) => ({
            bossReply: event.type === 'BOSS_REPLY' ? event.answer : context.bossReply,
        })),
        setPendingBossQuestion: assign(
            ({ context, event }, params: { stateId: ResumableStateId; sourceItem: string; roleId: string }) => {
                const question = questionOf(event);
                return {
                    pendingBossQuestion:
                        question === undefined
                            ? context.pendingBossQuestion
                            : {
                                  questionId: params.stateId,
                                  resumeStateId: params.stateId,
                                  sourceItem: params.sourceItem,
                                  asker: { kind: 'role' as const, roleId: params.roleId },
                                  question,
                              },
                    bossReply: undefined,
                };
            },
        ),
        clearBossReplyContext: assign(() => ({
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
        keepBaseCommit: assign(({ context, event }) => ({
            baseCommit: keptStdout(event, 'ready', true) ?? context.baseCommit,
        })),
        keepBefore: assign(({ event }) => {
            const observed = keptStdout(event, 'observed', true);
            return { observed, before: observed };
        }),
        acceptDirectImplementation: assign(({ context, event }) => ({
            coderOutput: coderOutputOf(event, 'directImplementation') ?? context.coderOutput,
            irNumber: undefined,
            irTask: undefined,
            correctionSent: false,
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
        acceptNewIr: assign(({ context, event }) => ({
            irNumber: normalizeIrNumber(hasGuard(event, 'newIr')?.irNumber) ?? context.irNumber,
            irTask: undefined,
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
        acceptMoreTasks: assign(({ context, event }) => {
            const output = hasGuard(event, 'moreTasks');
            return {
                irNumber: normalizeIrNumber(output?.irNumber) ?? context.irNumber,
                irTask: normalizeIrTask(output?.irTask) ?? context.irTask,
                pendingBossQuestion: undefined,
                bossReply: undefined,
            };
        }),
        acceptFinalTask: assign(({ context, event }) => {
            const output = hasGuard(event, 'finalTask');
            return {
                coderOutput: coderOutputOf(event, 'finalTask') ?? context.coderOutput,
                irNumber: normalizeIrNumber(output?.irNumber) ?? context.irNumber,
                irTask: normalizeIrTask(output?.irTask) ?? context.irTask,
                correctionSent: false,
                pendingBossQuestion: undefined,
                bossReply: undefined,
            };
        }),
        keepPassedCheck: assign(({ context, event }) => ({
            checkResult: keptStdout(event, 'passed', true) ?? context.checkResult,
        })),
        sendCoderBack: assign(({ context, event }) => ({
            checkResult: keptStdout(event, 'refused', false) ?? context.checkResult,
            correctionSent: true,
        })),
        parkCheckRefusedAgain: assign(({ event }) => {
            const checkResult = keptStdout(event, 'refused', false);
            return {
                checkResult,
                lastError: { name: 'CheckRefused', message: CHECK_REFUSED_AGAIN_REPORT + '\n' + checkResult },
            };
        }),
        parkSetupRefused: assign(({ event }) => {
            const baseCommit = keptStdout(event, 'refused', false);
            return {
                baseCommit,
                lastError: { name: 'SetupRefused', message: SETUP_REFUSED_REPORT + '\n' + baseCommit },
            };
        }),
        parkObserveRefused: assign(({ event }) => {
            const observed = keptStdout(event, 'refused', false);
            return {
                observed,
                before: undefined,
                lastError: { name: 'ObservationRefused', message: OBSERVE_REFUSED_REPORT + '\n' + observed },
            };
        }),
        finishClean: assign(({ context, event }) => {
            const assessment = reviewVerdict(event, 'clean');
            return {
                terminalOutput:
                    assessment !== undefined && typeof context.checkResult === 'string'
                        ? {
                              status: 'complete' as const,
                              lastCodeCommit: context.checkResult,
                              finalEvaluatedRevision: assessment.evaluatedRevision,
                              allReviewsPassed: true as const,
                          }
                        : context.terminalOutput,
            };
        }),
        finishReadyWithFindings: assign(({ context, event }) => {
            const assessment = reviewVerdict(event, 'ready-with-findings');
            return {
                terminalOutput:
                    assessment !== undefined && typeof context.checkResult === 'string'
                        ? {
                              status: 'ready-with-findings' as const,
                              lastCodeCommit: context.checkResult,
                              finalEvaluatedRevision: assessment.evaluatedRevision,
                              reviewerOutput: assessment.reviewerOutput,
                          }
                        : context.terminalOutput,
            };
        }),
        finishBlocked: assign(({ context, event }) => {
            const assessment = reviewVerdict(event, 'blocked');
            return {
                terminalOutput:
                    assessment !== undefined && typeof context.checkResult === 'string'
                        ? {
                              status: 'review-blocked' as const,
                              lastCodeCommit: context.checkResult,
                              assessment: {
                                  verdict: assessment.verdict,
                                  evaluatedRevision: assessment.evaluatedRevision,
                                  reviewerOutput: assessment.reviewerOutput,
                              },
                          }
                        : context.terminalOutput,
            };
        }),
        finishReviewInvalid: assign(({ context, event }) => ({
            terminalOutput:
                typeof context.checkResult === 'string'
                    ? {
                          status: 'review-failed' as const,
                          lastCodeCommit: context.checkResult,
                          error: invalidReviewError(event),
                      }
                    : context.terminalOutput,
        })),
        finishReviewAuthoredFailure: assign(({ context, event }) => {
            const result = authoredChildResult(actorError(event), REVIEW_PLAYBOOK_ID);
            return {
                terminalOutput:
                    result !== undefined && typeof context.checkResult === 'string'
                        ? {
                              status: 'review-failed' as const,
                              lastCodeCommit: context.checkResult,
                              error: compactChildError(result),
                          }
                        : context.terminalOutput,
            };
        }),
        rememberMalformedOutput: assign((_args, params: { stateId: string }) => ({
            lastError: {
                name: 'MalformedActorOutput',
                message: `State ${params.stateId} received actor output that matches no accepted outcome.`,
            },
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
        rememberActorError: assign(({ event }) => ({
            lastError: normalizeError(actorError(event)),
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
        rememberReplyError: assign(() => ({
            lastError: {
                name: 'InvalidBossReply',
                message: 'BOSS_REPLY carried no answer for the pending question.',
            },
            pendingBossQuestion: undefined,
            bossReply: undefined,
        })),
    },
});

export const codeMachine = machineSetup.createMachine({
    id: 'code',
    description:
        'Coder carries out a coding request in phases of one commit each; the checked work goes to one review.',
    context: ({ input }) => ({
        runResults: typeof input?.runResults === 'string' ? input.runResults : '',
        correctionSent: false,
    }),
    initial: 'ready',
    on: {
        BOSS_INTERRUPT: bossInterrupts(['firstPhase', 'taskPhase']),
    },
    output: ({ context }): CodeOutput =>
        context.terminalOutput ?? {
            status: 'review-failed',
            lastCodeCommit: context.checkResult ?? '',
            error: { name: 'MissingTerminalResult', message: 'The run recorded no terminal result.' },
        },
    states: {
        ready: {
            id: 'ready',
            description: 'Waiting for a coding request.',
            tags: ['playbook.parked'],
            meta: { playbook: { stateId: 'ready', description: 'Waiting for a coding request.' } },
            on: {
                BOSS_INTENT: { guard: 'validIntent', target: 'setup', actions: 'startRequest' },
            },
        },
        setup: {
            id: 'setup',
            description: 'Making sure that the folder has a repository with a commit.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'setup',
                    description: 'Making sure that the folder has a repository with a commit.',
                },
            },
            invoke: {
                src: 'script',
                input: (): ScriptInput => ({
                    stateId: 'setup',
                    sourceItem: 'code-38',
                    command: SETUP_COMMAND,
                    values: {},
                    result: {
                        ready: "The command exited with status zero. Output shall include `baseCommit: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `baseCommit: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    { guard: 'setupReady', target: 'observe', actions: 'keepBaseCommit' },
                    { guard: 'setupRefused', target: 'failed', actions: 'parkSetupRefused' },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'setup' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        observe: {
            id: 'observe',
            description: 'Observing the folder before the work.',
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'observe', description: 'Observing the folder before the work.' } },
            invoke: {
                src: 'script',
                input: (): ScriptInput => ({
                    stateId: 'observe',
                    sourceItem: 'code-39',
                    command: OBSERVE_COMMAND,
                    values: {},
                    result: {
                        observed: "The command exited with status zero. Output shall include `observed: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `observed: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    { guard: 'observed', target: 'firstPhase', actions: 'keepBefore' },
                    { guard: 'observeRefused', target: 'failed', actions: 'parkObserveRefused' },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'observe' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        firstPhase: {
            id: 'firstPhase',
            description: 'Coder carries out the first phase of the coding request.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'firstPhase',
                    description: 'Coder carries out the first phase of the coding request.',
                    role: 'coder',
                },
            },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'firstPhase',
                    role: 'coder',
                    sourceItem: 'code-1',
                    prompt: FIRST_PHASE_PROMPT,
                    result: {
                        directImplementation: "Coder completed a new change intent as a direct implementation in one new commit, and the request allows direct implementation. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. Output shall include `coderOutput: <verbatim final text>`.",
                        newIr: "Coder started a new change intent by creating an IR in one new commit. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the requested obligations and their task assignments are recorded, and identifies the created IR. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`.",
                        moreTasks: "Coder continued an existing IR and implemented its next unfinished requested task in one new commit, and another requested task still has unfinished Coder work. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result identifies the IR and the implemented task. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>` and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.",
                        finalTask: "Coder continued an existing IR and implemented its next unfinished requested task in one new commit, and all requested tasks are complete, even if other IR tasks remain unfinished. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. The result identifies the IR and the implemented task. Output shall include `coderOutput: <verbatim final text>`, `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.",
                        needsBossReply: NEEDS_BOSS_REPLY,
                    },
                    ...(typeof context.callerInput === 'string' ? { callerInput: context.callerInput } : {}),
                    runResults: context.runResults,
                    ...continuation(context, 'firstPhase'),
                }),
                onDone: [
                    {
                        guard: 'directImplementation',
                        target: 'check',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'firstPhase',
                                    target: 'check',
                                    acceptedOutcome: 'directImplementation',
                                },
                            },
                            'acceptDirectImplementation',
                        ],
                    },
                    {
                        guard: 'newIr',
                        target: 'taskPhase',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'firstPhase', target: 'taskPhase', acceptedOutcome: 'newIr' },
                            },
                            'acceptNewIr',
                        ],
                    },
                    {
                        guard: 'moreTasks',
                        target: 'taskPhase',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'firstPhase', target: 'taskPhase', acceptedOutcome: 'moreTasks' },
                            },
                            'acceptMoreTasks',
                        ],
                    },
                    {
                        guard: 'finalTask',
                        target: 'check',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'firstPhase', target: 'check', acceptedOutcome: 'finalTask' },
                            },
                            'acceptFinalTask',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'firstPhase',
                                    target: 'awaitBossReply',
                                    acceptedOutcome: 'needsBossReply',
                                },
                            },
                            {
                                type: 'setPendingBossQuestion',
                                params: { stateId: 'firstPhase', sourceItem: 'code-1', roleId: 'coder' },
                            },
                        ],
                    },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'firstPhase' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        taskPhase: {
            id: 'taskPhase',
            description: 'Coder carries out the next unfinished requested IR task.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'taskPhase',
                    description: 'Coder carries out the next unfinished requested IR task.',
                    role: 'coder',
                },
            },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'taskPhase',
                    role: 'coder',
                    sourceItem: 'code-2',
                    prompt: TASK_PHASE_PROMPT,
                    result: {
                        moreTasks: "Coder implemented the next unfinished requested task of the IR in one new commit, and another requested task still has unfinished Coder work. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result identifies the IR and the implemented task. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>` and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.",
                        finalTask: "Coder implemented the next unfinished requested task of the IR in one new commit, and all requested tasks are complete, even if other IR tasks remain unfinished. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. The result identifies the IR and the implemented task. Output shall include `coderOutput: <verbatim final text>`, `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.",
                        needsBossReply: NEEDS_BOSS_REPLY,
                    },
                    ...(typeof context.callerInput === 'string' ? { callerInput: context.callerInput } : {}),
                    ...(typeof context.irNumber === 'string' ? { irNumber: context.irNumber } : {}),
                    runResults: context.runResults,
                    ...continuation(context, 'taskPhase'),
                }),
                onDone: [
                    {
                        guard: 'moreTasks',
                        target: 'taskPhase',
                        reenter: true,
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'taskPhase', target: 'taskPhase', acceptedOutcome: 'moreTasks' },
                            },
                            'acceptMoreTasks',
                        ],
                    },
                    {
                        guard: 'finalTask',
                        target: 'check',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'taskPhase', target: 'check', acceptedOutcome: 'finalTask' },
                            },
                            'acceptFinalTask',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'taskPhase',
                                    target: 'awaitBossReply',
                                    acceptedOutcome: 'needsBossReply',
                                },
                            },
                            {
                                type: 'setPendingBossQuestion',
                                params: { stateId: 'taskPhase', sourceItem: 'code-2', roleId: 'coder' },
                            },
                        ],
                    },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'taskPhase' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        check: {
            id: 'check',
            description: 'Checking that the work is committed.',
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'check', description: 'Checking that the work is committed.' } },
            invoke: {
                src: 'script',
                input: ({ context }): ScriptInput => ({
                    stateId: 'check',
                    sourceItem: 'code-40',
                    command: CHECK_COMMAND,
                    values: { before: context.before },
                    result: {
                        passed: "The command exited with status zero. Output shall include `checkResult: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `checkResult: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    { guard: 'checkPassed', target: 'review', actions: 'keepPassedCheck' },
                    { guard: 'checkRefusedFirst', target: 'correction', actions: 'sendCoderBack' },
                    { guard: 'checkRefusedAgain', target: 'failed', actions: 'parkCheckRefusedAgain' },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'check' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        correction: {
            id: 'correction',
            description: 'Coder puts right what the check of the committed work refused.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'correction',
                    description: 'Coder puts right what the check of the committed work refused.',
                    role: 'coder',
                },
            },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'correction',
                    role: 'coder',
                    sourceItem: 'code-41',
                    prompt: CORRECTION_PROMPT,
                    result: {
                        replied: "Coder replied, whatever the reply says, unless Coder asked Boss a question.",
                        needsBossReply: NEEDS_BOSS_REPLY,
                    },
                    ...(typeof context.checkResult === 'string' ? { checkResult: context.checkResult } : {}),
                    ...continuation(context, 'correction'),
                }),
                onDone: [
                    {
                        guard: 'replied',
                        target: 'check',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'correction', target: 'check', acceptedOutcome: 'replied' },
                            },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'correction',
                                    target: 'awaitBossReply',
                                    acceptedOutcome: 'needsBossReply',
                                },
                            },
                            {
                                type: 'setPendingBossQuestion',
                                params: { stateId: 'correction', sourceItem: 'code-41', roleId: 'coder' },
                            },
                        ],
                    },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'correction' } },
                    },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        review: {
            id: 'review',
            description: 'Playbook review reviews the checked work.',
            tags: ['playbook.suspended'],
            meta: { playbook: { stateId: 'review', description: 'Playbook review reviews the checked work.' } },
            invoke: {
                src: 'playbook',
                input: ({ context }): PlaybookInput => ({
                    stateId: 'review',
                    sourceItem: 'code-3',
                    playbookId: REVIEW_PLAYBOOK_ID,
                    text: composeReviewText(context),
                }),
                onDone: [
                    {
                        guard: 'reviewClean',
                        target: 'done',
                        actions: [
                            'finishClean',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Reviewed work committed',
                                    complete: true,
                                    identifiers: [
                                        { name: 'evaluatedRevision', from: 'result', path: ['evaluatedRevision'] },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        guard: 'reviewReadyWithFindings',
                        target: 'passedWithFindings',
                        actions: [
                            'finishReadyWithFindings',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Work committed, review findings remain',
                                    complete: true,
                                    identifiers: [
                                        { name: 'evaluatedRevision', from: 'result', path: ['evaluatedRevision'] },
                                    ],
                                },
                            },
                        ],
                    },
                    { guard: 'reviewBlocked', target: 'reviewBlocked', actions: 'finishBlocked' },
                    { guard: 'reviewInvalid', target: 'reviewFailed', actions: 'finishReviewInvalid' },
                    {
                        target: 'failed',
                        actions: { type: 'rememberMalformedOutput', params: { stateId: 'review' } },
                    },
                ],
                onError: [
                    {
                        guard: 'reviewAuthoredFailure',
                        target: 'reviewFailed',
                        actions: 'finishReviewAuthoredFailure',
                    },
                    { target: 'failed', actions: 'rememberActorError' },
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
                BOSS_REPLY: [
                    ...resumableStates(['firstPhase', 'taskPhase', 'correction']),
                    { target: 'failed', actions: 'rememberReplyError' },
                ],
                BOSS_INTENT: { guard: 'validIntent', target: 'setup', actions: 'startRequest' },
            },
        },
        failed: {
            id: 'failed',
            description: 'The run stopped on a failure that Boss can recover from.',
            tags: ['playbook.parked'],
            meta: {
                playbook: {
                    stateId: 'failed',
                    description: 'The run stopped on a failure that Boss can recover from.',
                },
            },
            on: {
                BOSS_INTENT: { guard: 'validIntent', target: 'setup', actions: 'startRequest' },
            },
        },
        done: {
            id: 'done',
            type: 'final',
            description: 'The coding request is complete and its one review was clean.',
            meta: {
                playbook: {
                    stateId: 'done',
                    description: 'The coding request is complete and its one review was clean.',
                    terminal: 'success',
                },
            },
        },
        passedWithFindings: {
            id: 'passedWithFindings',
            type: 'final',
            description: 'The coding request passed its one review as ready with findings.',
            meta: {
                playbook: {
                    stateId: 'passedWithFindings',
                    description: 'The coding request passed its one review as ready with findings.',
                    terminal: 'success',
                },
            },
        },
        reviewBlocked: {
            id: 'reviewBlocked',
            type: 'final',
            description: 'The one review blocked the work of the coding request.',
            meta: {
                playbook: {
                    stateId: 'reviewBlocked',
                    description: 'The one review blocked the work of the coding request.',
                    terminal: 'failure',
                },
            },
        },
        reviewFailed: {
            id: 'reviewFailed',
            type: 'final',
            description:
                'The one review returned an unknown verdict or an invalid record, or ended in an authored abort or failure; the run is unfinished.',
            meta: {
                playbook: {
                    stateId: 'reviewFailed',
                    description:
                        'The one review returned an unknown verdict or an invalid record, or ended in an authored abort or failure; the run is unfinished.',
                    terminal: 'failure',
                },
            },
        },
    },
});
