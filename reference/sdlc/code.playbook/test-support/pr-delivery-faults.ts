// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createMachine } from 'xstate';
import type { PlaybookRuntime, PlaybookSession } from '@sublang/playbook/runtime';
import { createXStatePlaybookRuntime } from '@sublang/playbook/xstate-runtime';
import { authoredChildResult, devMachine } from '../../../dev/playbooks/dev/dev.playbook/dev.fsm.js';
import devRuntime, { _internal as devLink, validateOptions } from '../../../dev/playbooks/dev/dev.playbook/dev.playbook.js';
import type { DevPlaybookRegistryEntry } from '../../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import { prMachine } from '../../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import type { PlaybookCaptainRegistryEntry } from '../playbook-captain.js';
import { stateOf } from './machine-items.js';

type CallerScenario = 'caller-stop' | 'unrelayed-stop' | 'caller-open';
export type PrDeliveryFaultScenario = 'nested-stop' | 'open-stop' | 'confirmation-stop' | CallerScenario;
export const AFTER_PR_MARKER = 'IR126_AFTER_PR';

function beforeScript(runtime: PlaybookRuntime, stateId: string, act: () => void): PlaybookRuntime {
  const withFault = (session: PlaybookSession): PlaybookSession => ({
    ...session,
    ports: {
      ...session.ports,
      async recordStep(step, position) {
        await session.ports.recordStep?.(step, position);
        // The shared script actor awaits this port inside its invocation,
        // before spawning the shell. On a throw its shipped onError arm parks the leaf.
        if (step.kind === 'script' && step.stateId === stateId && step.result === undefined) {
          act();
        }
      },
    },
  });
  const { restore, adopt } = runtime;
  return {
    ...runtime,
    init: (session) => runtime.init(withFault(session)),
    ...(restore && {
      restore: (session, snapshot) => restore.call(runtime, withFault(session), snapshot),
    }),
    ...(adopt && {
      adopt: (session, snapshot, context) => adopt.call(runtime, withFault(session), snapshot, context),
    }),
  };
}

function createCallerRuntimeFactory(scenario: CallerScenario) {
  const description = 'Analyst records the handoff after the pull request workflow.';
  const handoffTarget = scenario === 'caller-open' ? 'stopped' : 'done';
  const { config, implementations } = devMachine;
  const states = config.states!;
  const planning = stateOf(devMachine, 'dev-1');
  const prCall = stateOf(devMachine, 'dev-6');
  const callState = states[prCall]!;
  const invoke = callState.invoke;
  if (!invoke || !('src' in invoke) || !Array.isArray(invoke.onDone) || !Array.isArray(invoke.onError)) {
    throw new Error('Expected the DEV pull request call and its completion arms.');
  }
  const authoredPrFailure = invoke.onError.find((arm) =>
    typeof arm === 'object' && typeof arm.guard === 'object' && arm.guard.type === 'isAuthoredChildFailure');
  if (authoredPrFailure === undefined) throw new Error('Expected the DEV arm for a typed PR failure.');
  const { playbook: { delivery: _relay, ...playbook }, ...meta } = callState.meta!;
  const machine = createMachine({
    ...config,
    states: {
      ...states,
      [prCall]: {
        ...callState,
        ...(scenario === 'unrelayed-stop' && { meta: { ...meta, playbook } }),
        invoke: {
          ...invoke,
          ...(scenario === 'caller-open'
            ? {
                onError: [
                  {
                    ...authoredPrFailure,
                    guard: ({ event }: { event: { error: unknown } }) => {
                      const result = authoredChildResult(event.error, 'pr');
                      return result?.status === 'ok' && result.terminal?.stateId === 'mergeUnconfirmed';
                    },
                    target: 'afterPr',
                  },
                  ...invoke.onError,
                ],
              }
            : {
                onDone: invoke.onDone.map((arm) =>
                  typeof arm === 'object' && arm.guard === 'merged' ? { ...arm, target: 'afterPr' } : arm),
              }),
        },
      },
      afterPr: {
        id: 'afterPr',
        description,
        meta: { playbook: { stateId: 'afterPr', description, role: 'analyst' } },
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: {
            stateId: 'afterPr',
            sourceItem: 'DEV-FIXTURE-1',
            role: 'analyst',
            prompt: `${AFTER_PR_MARKER}\nRecord the handoff after the pull request workflow.`,
            result: { handoffRecorded: 'Analyst recorded the delivery handoff.' },
          },
          onDone: [
            {
              guard: ({ event }) => (event.output as { guard?: string })?.guard === 'handoffRecorded',
              target: handoffTarget,
              actions: {
                type: 'playbook.acceptedOutcome',
                params: { source: 'afterPr', target: handoffTarget, acceptedOutcome: 'handoffRecorded' },
              },
            },
            { target: 'failed', actions: 'rememberMalformedPlanning' },
          ],
          onError: { target: 'failed', actions: 'rememberPlayerError' },
        },
      },
    },
  }, implementations);

  // The shipped link keeps its construction spec private. Reuse its exported
  // pieces and declare the original planning contract alongside the fixture step.
  const planningOutcome = { fields: { planningResult: 'presentation' } } as const;
  const unchangedOutcome = { fields: {} } as const;
  return createXStatePlaybookRuntime(machine, {
    label: 'DEV',
    compat: devRuntime.compat,
    entryEvent: { type: 'BOSS_INTENT', textField: 'bossIntent', contextField: 'developmentRequest' },
    bossEvents: [],
    roleStates: {
      [planning]: { role: 'analyst', label: states[planning]!.description! },
      afterPr: { role: 'analyst', label: description },
    },
    outcomeAuthority: {
      governedPlayerStates: {
        [planning]: {
          discussionComplete: unchangedOutcome,
          code: planningOutcome,
          decideThenCode: planningOutcome,
          codeViaPullRequest: planningOutcome,
          decideThenCodeViaPullRequest: planningOutcome,
          needsBossReply: { fields: { question: 'presentation' } },
        },
        afterPr: { handoffRecorded: unchangedOutcome },
      },
    },
    composePlayerPrompt: devLink.composePlayerPrompt,
    snapshotOptions: validateOptions,
    machineInput: ({ runResults }) => runResults === undefined ? {} : { runResults },
    transitionEventFields: ['bossIntent', 'answer', 'questionId'],
    resumableStateIds: devLink.RESUMABLE_STATE_IDS,
    unfinishedFinalStateIds: devLink.UNFINISHED_FINAL_STATE_IDS,
    verbatimPayloadFields: devLink.VERBATIM_PAYLOAD_FIELDS,
  });
}

/** Pass the returned function to repositoryFixture's wrapRegistry hook. */
export function wrapPrDeliveryRegistry(scenario: PrDeliveryFaultScenario) {
  if (scenario !== 'nested-stop' && scenario !== 'open-stop' && scenario !== 'confirmation-stop') {
    const createRuntime = createCallerRuntimeFactory(scenario);
    const createDevRuntime: DevPlaybookRegistryEntry['createRuntime'] = (options) => createRuntime(options);
    return <T extends PlaybookCaptainRegistryEntry>(entry: T): T => entry.id === 'dev'
      ? { ...entry, createRuntime: createDevRuntime }
      : entry;
  }
  const scriptItem = { 'nested-stop': 'pr-7', 'open-stop': 'pr-2', 'confirmation-stop': 'pr-6' } as const;
  return <T extends PlaybookCaptainRegistryEntry>(entry: T): T => entry.id === 'pr'
    ? {
        ...entry,
        createRuntime(options) {
          const stateId = stateOf(prMachine, scriptItem[scenario]);
          return beforeScript(entry.createRuntime(options), stateId, () => {
            throw new Error(`IR-126 injected invocation failure at ${stateId}.`);
          });
        },
      }
    : entry;
}

/** Runs `act` after CODE has returned to DEV and before DEV checks HEAD. */
export function wrapDevHeadCheck(act: () => void) {
  return <T extends PlaybookCaptainRegistryEntry>(entry: T): T => entry.id === 'dev'
    ? { ...entry, createRuntime: (options) => beforeScript(entry.createRuntime(options), stateOf(devMachine, 'dev-53'), act) }
    : entry;
}
