// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type {
  JsonValue,
  PlaybookFailureCause,
  PlaybookNoOutcomeReply,
  PlaybookRecoveryCheckpoint,
  PlaybookRuntimeSnapshot,
  PlaybookStepRecord,
} from './runtime.js';

function record(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The one actor the checkpointed state invoked: what it runs and, for a player, for which role. */
function invocation({ machine }: PlaybookRecoveryCheckpoint): { src: JsonValue | undefined; role?: JsonValue } | undefined {
  const children = record(machine) && record(machine.children) ? Object.values(machine.children) : [];
  const child = children.length === 1 ? children[0] : undefined;
  if (!record(child)) return undefined;
  const input = record(child.snapshot) ? child.snapshot.input : undefined;
  return { src: child.src, ...(record(input) ? { role: input.role } : {}) };
}

type StoppedStep = Pick<PlaybookRuntimeSnapshot, 'recoveryCheckpoint' | 'roleResumeTokens'> &
  Partial<Pick<PlaybookRuntimeSnapshot, 'pendingBossQuestions'>>;

/**
 * recovery-3: a player's conversation is missing where it asked the pending
 * question or its call already had an exchange, and none is held; going on
 * then begins a new one.
 */
export function conversationIsMissing(
  { recoveryCheckpoint, roleResumeTokens, pendingBossQuestions = [] }: StoppedStep,
): boolean {
  if (pendingBossQuestions.length > 0) {
    return pendingBossQuestions.some(({ asker }) =>
      asker.kind === 'role' && !Object.hasOwn(roleResumeTokens, asker.roleId));
  }
  const step = recoveryCheckpoint && invocation(recoveryCheckpoint);
  return step?.src === 'player' && recoveryCheckpoint!.call !== undefined &&
    !Object.hasOwn(roleResumeTokens, String(step.role));
}

/**
 * recovery-33: whether a stopped step may go on without Boss. The engine
 * refuses an `automatic` continuation by it, and the shell starts none
 * without it.
 */
export function goesOnWithoutBoss(
  stopped: StoppedStep,
  assessesReply: boolean,
  cause?: PlaybookFailureCause,
): boolean {
  const { recoveryCheckpoint: checkpoint, pendingBossQuestions = [] } = stopped;
  if (assessesReply) return true;
  if (pendingBossQuestions.length > 0) {
    return pendingBossQuestions.every(({ asker }) => asker.kind === 'role') && !conversationIsMissing(stopped);
  }
  if (checkpoint === undefined) return false;
  if (checkpoint.result !== undefined) return true;
  if (invocation(checkpoint)?.src !== 'player' || checkpoint.delivered) return false;
  if (checkpoint.call === undefined) return true;
  return checkpoint.reply !== undefined && !conversationIsMissing(stopped) &&
    !(cause?.code === 'no-outcome' && (cause.evidence as { reply?: unknown }).reply === 'none-can-fit');
}

/** What the `no-outcome` cause records of a reply (call-continuation-7). */
export type PlaybookNoOutcomeEvidence = { readonly reply: PlaybookNoOutcomeReply; readonly account?: string };

const NO_OUTCOME: Readonly<Record<PlaybookNoOutcomeReply, string>> = {
  empty: 'callPlayer returned status=ok with no finalText',
  'not-yet': "the player's reply is not yet an outcome",
  'none-can-fit': "no declared outcome can fit the player's reply",
};

/** call-continuation-7: what the stop of a call whose last reply is no outcome says. */
export function noOutcomeMessage({ reply, account }: PlaybookNoOutcomeEvidence): string {
  return `captainBridge: ${NO_OUTCOME[reply]}${account === undefined ? '' : `: ${account}`}`;
}

/**
 * recovery-27: an interrupted position with what the journal holds of its
 * step: the accepted result, else the saved reply, and, where that reply was
 * read as no outcome, that stop in place of the interruption.
 */
export function withJournalledStep(
  position: PlaybookRuntimeSnapshot,
  { reply, backgroundTasks, result }: Pick<PlaybookStepRecord, 'reply' | 'backgroundTasks' | 'result'>,
): PlaybookRuntimeSnapshot {
  const { reply: _reply, backgroundTasks: _tasks, ...start } = position.recoveryCheckpoint!;
  const settled = record(result) ? result : {};
  if (typeof settled.guard === 'string') return { ...position, recoveryCheckpoint: { ...start, result } };
  const replied: PlaybookRuntimeSnapshot = reply === undefined ? position : {
    ...position,
    recoveryCheckpoint: { ...start, reply, ...(backgroundTasks === undefined ? {} : { backgroundTasks }) },
  };
  if (typeof settled.exchange !== 'string' || !Object.hasOwn(NO_OUTCOME, settled.exchange)) return replied;
  const evidence = {
    reply: settled.exchange as PlaybookNoOutcomeReply,
    ...(typeof settled.account === 'string' ? { account: settled.account } : {}),
  };
  const machine = position.machine as Record<string, JsonValue>;
  return {
    ...replied,
    machine: {
      ...machine,
      context: {
        ...(machine.context as Record<string, JsonValue>),
        lastError: { name: 'Error', message: noOutcomeMessage(evidence), cause: { code: 'no-outcome', evidence } },
      },
    },
  };
}
