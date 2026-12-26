// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ResumableStateId = 'inspecting';

export type BossQuestionAsker =
  | { readonly kind: 'captain' }
  | { readonly kind: 'role'; readonly roleId: string };

export interface PendingBossQuestion {
  readonly questionId: string;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: string;
  readonly asker: BossQuestionAsker;
  readonly question: string;
}

export interface NormalizedError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

/** Machine input: optional seeds only; the entry event supplies the request. */
export interface InspectMachineInput {
  readonly inspectionRequest?: string;
  readonly discussionContext?: string;
}

/** Terminal result of `inspect` (inspect-4, inspect-5). */
export type InspectMachineOutput =
  | { readonly status: 'complete'; readonly report: string }
  | { readonly status: 'unavailable'; readonly report: string };

export interface InspectContext {
  inspectionRequest: string | undefined;
  discussionContext: string;
  status: 'complete' | 'unavailable' | undefined;
  report: string | undefined;
  pendingBossQuestion: PendingBossQuestion | undefined;
  bossReply: string | undefined;
  lastError: NormalizedError | undefined;
}

export type InspectEvent =
  | { type: 'BOSS_INTENT'; inspectionRequest: string; discussionContext?: string }
  | { type: 'BOSS_INTERRUPT'; targetId: 'inspecting' }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export interface PlayerInput {
  readonly stateId: string;
  readonly role: string;
  readonly sourceItem: string;
  readonly prompt: string;
  readonly result: Readonly<Record<string, string>>;
  readonly inspectionRequest: string | undefined;
  readonly discussionContext: string;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type PlayerOutput =
  | { readonly guard: 'completed'; readonly status: 'complete'; readonly report: string }
  | { readonly guard: 'unavailable'; readonly status: 'unavailable'; readonly report: string }
  | { readonly guard: 'needsBossReply'; readonly question: string };

/** No parallel group is declared. */
export const concurrentRoleSets: readonly (readonly string[])[] = [];

// ---------------------------------------------------------------------------
// Static prompt and result contract (inspect-1)
// ---------------------------------------------------------------------------

const NEEDS_BOSS_REPLY =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const INSPECT_PROMPT = [
  'Inspect the requested material and give an evidence-based explanation.',
  'Use the attachments actually supplied to this call. Attachment names and metadata alone do not prove what their bytes show.',
  'For a request about a running interface, use the available browser tools to open the requested location, inspect it, and capture a screenshot when needed to support the explanation. Request screenshots as native image content by omitting an explicit filename when the tool supports that form.',
  'Reason from the images or tool results you actually receive, and explain the concrete observations that support your conclusions. Distinguish observed behavior from inference. Never claim to have opened, captured, or viewed something that the available evidence does not establish.',
  'Do not edit repository files, create commits, implement changes, or make unrelated changes to the inspected application. Browser interaction remains within the inspection Boss requested.',
  'If a missing choice or target prevents a useful inspection, ask Boss one concise question carrying every detail needed to answer. Do not invent the missing target.',
  'If required evidence or tools are unavailable, explain exactly what is unavailable and what that prevents you from concluding. Do not substitute a promise to inspect later for a result.',
  "Otherwise, complete the requested inspection and explain the findings, answering Boss's request directly. Make clear which captured figures support the findings without inventing a file path or asset identifier.",
  '',
  '> Inspection request: <inspection-request>',
  '> Discussion context: <discussion-context>',
].join('\n');

const INSPECT_RESULT = {
  completed:
    "Inspector's response affirmatively supports that Inspector completed the requested inspection and explained the findings, whatever its presentation format. Output shall include `status` (the string complete) and `report: <verbatim final text>`.",
  unavailable:
    "Inspector's response affirmatively supports that required evidence or tools are unavailable and explains what is missing, whatever its presentation format. Output shall include `status` (the string unavailable) and `report: <verbatim final text>`.",
  needsBossReply: NEEDS_BOSS_REPLY,
} as const;

// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function outputOf(event: unknown): Record<string, unknown> | undefined {
  if (!isRecord(event)) return undefined;
  const output = event.output;
  return isRecord(output) ? output : undefined;
}

function terminalOutput(
  event: unknown,
  guard: 'completed' | 'unavailable',
  status: 'complete' | 'unavailable',
): { status: 'complete' | 'unavailable'; report: string } | undefined {
  const output = outputOf(event);
  if (!output || output.guard !== guard || output.status !== status) return undefined;
  const report = output.report;
  return isNonBlank(report) ? { status, report } : undefined;
}

function questionOf(event: unknown): string | undefined {
  const output = outputOf(event);
  if (!output || output.guard !== 'needsBossReply') return undefined;
  return isNonBlank(output.question) ? output.question : undefined;
}

function normalizeError(event: unknown, fallback: string): NormalizedError {
  const error = isRecord(event) ? event.error : undefined;
  if (error instanceof Error) {
    return typeof error.stack === 'string'
      ? { name: error.name, message: error.message, stack: error.stack }
      : { name: error.name, message: error.message };
  }
  if (typeof error === 'string' && error.length > 0) return { name: 'Error', message: error };
  return { name: 'Error', message: fallback };
}

function machineOutput(context: InspectContext): InspectMachineOutput {
  if ((context.status === 'complete' || context.status === 'unavailable') && typeof context.report === 'string') {
    return { status: context.status, report: context.report };
  }
  throw new Error('inspect reached a final state without a terminal result');
}

/** One guarded root transition per jumpable state. */
function bossInterrupts<const T extends readonly ResumableStateId[]>(ids: T) {
  return ids.map(
    id =>
      ({
        guard: { type: 'canInterruptTo', params: { targetId: id } },
        target: `#${id}`,
        reenter: true,
        actions: 'clearForRestart',
      }) as const,
  );
}

/** One guarded resume transition per Boss-reply-capable working leaf. */
function resumableStates<const T extends readonly ResumableStateId[]>(ids: T) {
  return ids.map(
    id =>
      ({
        guard: { type: 'canResume', params: { stateId: id } },
        target: `#${id}`,
        actions: 'rememberBossReply',
      }) as const,
  );
}

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------

export const inspectMachine = setup({
  types: {
    context: {} as InspectContext,
    events: {} as InspectEvent,
    input: {} as InspectMachineInput | undefined,
    output: {} as InspectMachineOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
  },
  guards: {
    hasInspectionRequest: ({ event }) => event.type === 'BOSS_INTENT' && isNonBlank(event.inspectionRequest),
    canInterruptTo: ({ context, event }, params: { targetId: string }) =>
      event.type === 'BOSS_INTERRUPT' && event.targetId === params.targetId && isNonBlank(context.inspectionRequest),
    canResume: ({ context, event }, params: { stateId: string }) => {
      if (event.type !== 'BOSS_REPLY' || !isNonBlank(event.answer)) return false;
      const pending = context.pendingBossQuestion;
      if (!pending || pending.resumeStateId !== params.stateId) return false;
      return event.questionId === undefined || event.questionId === pending.questionId;
    },
    isCompleted: ({ event }) => terminalOutput(event, 'completed', 'complete') !== undefined,
    isUnavailable: ({ event }) => terminalOutput(event, 'unavailable', 'unavailable') !== undefined,
    isBossQuestion: ({ event }) => questionOf(event) !== undefined,
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    startInspection: assign(({ context, event }) => {
      if (event.type !== 'BOSS_INTENT') return {};
      return {
        inspectionRequest: event.inspectionRequest,
        discussionContext:
          typeof event.discussionContext === 'string' ? event.discussionContext : context.discussionContext,
        status: undefined,
        report: undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
        lastError: undefined,
      };
    }),
    clearForRestart: assign({
      status: undefined,
      report: undefined,
      pendingBossQuestion: undefined,
      bossReply: undefined,
      lastError: undefined,
    }),
    rememberCompleted: assign(({ event }) => {
      const result = terminalOutput(event, 'completed', 'complete');
      return {
        status: result?.status,
        report: result?.report,
        pendingBossQuestion: undefined,
        bossReply: undefined,
      };
    }),
    rememberUnavailable: assign(({ event }) => {
      const result = terminalOutput(event, 'unavailable', 'unavailable');
      return {
        status: result?.status,
        report: result?.report,
        pendingBossQuestion: undefined,
        bossReply: undefined,
      };
    }),
    setPendingBossQuestion: assign(({ event }) => {
      const question = questionOf(event);
      const pending: PendingBossQuestion | undefined =
        question === undefined
          ? undefined
          : {
              questionId: 'inspecting',
              resumeStateId: 'inspecting',
              sourceItem: 'inspect-1',
              asker: { kind: 'role', roleId: 'inspector' },
              question,
            };
      return { pendingBossQuestion: pending, bossReply: undefined };
    }),
    rememberBossReply: assign(({ event }) => (event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {})),
    clearBossReplyContext: assign({ pendingBossQuestion: undefined, bossReply: undefined }),
    rememberMalformedOutput: assign({
      lastError: { name: 'Error', message: 'Inspector returned a malformed result.' },
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    rememberPlayerError: assign(({ event }) => ({
      lastError: normalizeError(event, 'The Inspector call failed or was interrupted.'),
      pendingBossQuestion: undefined,
      bossReply: undefined,
    })),
    rememberInvalidReply: assign({
      lastError: { name: 'Error', message: 'Boss reply was empty or matched no pending question.' },
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
  },
}).createMachine({
  id: 'inspect',
  description: 'Investigates and explains existing material or a running interface.',
  context: ({ input }) => ({
    inspectionRequest: input?.inspectionRequest,
    discussionContext: input?.discussionContext ?? '',
    status: undefined,
    report: undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
    lastError: undefined,
  }),
  initial: 'ready',
  on: {
    BOSS_INTERRUPT: bossInterrupts(['inspecting']),
  },
  output: ({ context }) => machineOutput(context),
  states: {
    ready: {
      id: 'ready',
      description: 'Waiting for an inspection request.',
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'ready', description: 'Waiting for an inspection request.' } },
      on: {
        BOSS_INTENT: { guard: 'hasInspectionRequest', target: 'inspecting', actions: 'startInspection' },
      },
    },
    inspecting: {
      id: 'inspecting',
      description: 'Inspector inspects the requested material and explains the findings.',
      tags: ['playbook.busy'],
      meta: {
        playbook: {
          stateId: 'inspecting',
          description: 'Inspector inspects the requested material and explains the findings.',
          role: 'inspector',
        },
      },
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'inspecting',
          role: 'inspector',
          sourceItem: 'inspect-1',
          prompt: INSPECT_PROMPT,
          result: INSPECT_RESULT,
          inspectionRequest: context.inspectionRequest,
          discussionContext: context.discussionContext,
          ...(context.pendingBossQuestion !== undefined && context.pendingBossQuestion.resumeStateId === 'inspecting'
            ? { pendingBossQuestion: context.pendingBossQuestion }
            : {}),
          ...(context.bossReply !== undefined ? { bossReply: context.bossReply } : {}),
        }),
        onDone: [
          {
            guard: 'isCompleted',
            target: 'complete',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'inspecting', target: 'complete', acceptedOutcome: 'completed' },
              },
              'rememberCompleted',
            ],
          },
          {
            guard: 'isUnavailable',
            target: 'unavailable',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'inspecting', target: 'unavailable', acceptedOutcome: 'unavailable' },
              },
              'rememberUnavailable',
            ],
          },
          {
            guard: 'isBossQuestion',
            target: 'awaitBossReply',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: { source: 'inspecting', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' },
              },
              'setPendingBossQuestion',
            ],
          },
          { target: 'failed', actions: 'rememberMalformedOutput' },
        ],
        onError: { target: 'failed', actions: 'rememberPlayerError' },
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
        BOSS_REPLY: [...resumableStates(['inspecting']), { target: 'failed', actions: 'rememberInvalidReply' }],
        BOSS_INTENT: { guard: 'hasInspectionRequest', target: 'inspecting', actions: 'startInspection' },
      },
    },
    failed: {
      id: 'failed',
      description: 'The inspection call failed or was interrupted; no inspection was completed.',
      tags: ['playbook.parked'],
      meta: {
        playbook: {
          stateId: 'failed',
          description: 'The inspection call failed or was interrupted; no inspection was completed.',
        },
      },
      on: {
        BOSS_INTENT: { guard: 'hasInspectionRequest', target: 'inspecting', actions: 'startInspection' },
      },
    },
    complete: {
      id: 'complete',
      type: 'final',
      description: 'The inspection is complete.',
      meta: {
        playbook: { stateId: 'complete', description: 'The inspection is complete.', terminal: 'success' },
      },
    },
    unavailable: {
      id: 'unavailable',
      type: 'final',
      description: 'The requested inspection could not be completed.',
      meta: {
        playbook: {
          stateId: 'unavailable',
          description: 'The requested inspection could not be completed.',
          terminal: 'failure',
        },
      },
    },
  },
});
