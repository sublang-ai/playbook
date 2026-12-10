// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';

import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import type { PlaybookCallResult } from '../../../src/runtime.js';
import review from '../review.playbook/review.registry.js';
import { reviewMachine } from '../review.playbook/review.fsm.js';
import type { PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import {
  executionConfigFromPlan,
  loadLaunchPlan,
  openSessionHost,
  type SessionHostController,
} from './session-host.js';

const exec = promisify(execFile);

type Policy = 'diagnostic' | 'clean-only' | 'accept-findings';

function verdictOf(output: unknown): unknown {
  return typeof output === 'object' && output !== null && 'verdict' in output
    ? output.verdict
    : undefined;
}

function callerEntry(id: Policy): PlaybookCaptainRegistryEntry {
  const meta = (stateId: string, description: string, terminal?: 'success' | 'failure') => ({
    playbook: { stateId, description, ...(terminal === undefined ? {} : { terminal }) },
  });
  const factory = createXStatePlaybookRuntime<Record<string, never>, object>(createMachine({
    initial: 'ready',
    context: { request: '' },
    states: {
      ready: {
        tags: 'playbook.parked',
        meta: meta('ready', 'Waiting for a request to assess.'),
        on: { START: { target: 'assess', actions: assign({ request: ({ event }) => event.text }) } },
      },
      assess: {
        tags: 'playbook.suspended',
        meta: meta('assess', 'Waiting for the independent assessment.'),
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({ stateId: 'assess', playbookId: 'review', text: context.request }),
          onDone: [
            { guard: ({ event }) => id === 'diagnostic' && verdictOf(event.output) === 'blocked', target: 'diagnose' },
            {
              guard: ({ event }) => verdictOf(event.output) === 'clean' ||
                (id === 'accept-findings' && verdictOf(event.output) === 'ready-with-findings'),
              target: 'continueWork',
            },
            { target: 'stop' },
          ],
          onError: 'childError',
        },
      },
      diagnose: {
        type: 'final',
        meta: meta('diagnose', 'The assessment was received for diagnosis.', 'success'),
      },
      continueWork: {
        type: 'final',
        meta: meta('continueWork', 'The assessment met the requirement for continuation.', 'success'),
      },
      stop: {
        type: 'final',
        meta: meta('stop', 'The assessment did not meet the requirement for continuation.', 'failure'),
      },
      childError: {
        type: 'final',
        meta: meta('childError', 'The call failed before it returned an assessment.', 'failure'),
      },
    },
  }), {
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    unfinishedFinalStateIds: new Set<string>(),
    entryEvent: { type: 'START', textField: 'text' },
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
  });
  return {
    id, command: id, intent: 'Obtain an independent assessment and decide how to use it.',
    artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: [], concurrentRoleSets: [], validateOptions: () => ({}),
    createRuntime: (_options, hostCapabilities) => factory({ configuredOptions: {}, hostCapabilities }),
  };
}

const reports = {
  clean: 'No findings remain. The proposed policy can be applied.',
  'ready-with-findings': 'The policy can be applied to the sandbox.\n\nUpdate the link in the index when reorganizing the examples.',
  blocked: 'The policy is blocked for the sandbox.\n\nBoth rules apply to the same case and disagree. Choose which rule takes precedence and verify the boundary case.',
} as const;

const transitions = {
  clean: { guard: 'noFindings', stateId: 'done' },
  'ready-with-findings': { guard: 'readyWithFindings', stateId: 'passedWithFindings' },
  blocked: { guard: 'hasFindings', stateId: 'unsettled' },
} as const;

const question = 'Which sandbox audience owns the disputed case?';
const answer = 'Reviewer, the integration team owns the disputed case.';

it.each([
  ['blocked', false, 'diagnostic', 'diagnose'],
  ['blocked', false, 'clean-only', 'stop'],
  ['blocked', false, 'accept-findings', 'stop'],
  ['blocked', true, 'diagnostic', 'diagnose'],
  ['blocked', true, 'clean-only', 'stop'],
  ['ready-with-findings', false, 'clean-only', 'stop'],
  ['ready-with-findings', false, 'accept-findings', 'continueWork'],
  ['ready-with-findings', true, 'accept-findings', 'continueWork'],
  ['clean', false, 'clean-only', 'continueWork'],
  ['clean', false, 'accept-findings', 'continueWork'],
  ['clean', true, 'clean-only', 'continueWork'],
] as const)('routes %s from maintained REVIEW (restore %s, caller %s) to %s', async (verdict, restore, id, destination) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'review-routing-')));
  const hosts: SessionHostController[] = [];
  try {
    const cwd = join(dir, 'repository');
    // The same committed scope gives every caller the same evaluated revision.
    const git = async (...args: string[]) => (await exec('git', args, {
      cwd,
      env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' },
    })).stdout.trim();
    await mkdir(cwd);
    await git('init', '-q');
    await writeFile(join(cwd, 'policy.md'), 'Policy for the sandbox\n');
    await git('add', 'policy.md');
    await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Set the review scope');
    const head = await git('rev-parse', 'HEAD');
    const request = `Assess policy.md at ${head} for sandbox use. Check the boundary case against both rules.`;
    const assessment = { verdict, evaluatedRevision: head, reviewerOutput: reports[verdict] };
    const registry = new Map<string, PlaybookCaptainRegistryEntry>([
      ['test:review', review],
      [`test:${id}`, callerEntry(id)],
    ]);
    const loadModule = async (specifier: string) => {
      const entry = registry.get(specifier);
      if (entry === undefined) throw new Error(`Unexpected registry ${specifier}`);
      return { default: entry };
    };
    const configPath = join(dir, 'playbook.config.yaml');
    await writeFile(configPath, [
      'captain: { adapter: claude, model: test-captain }',
      'players:',
      '  crew.coder: { adapter: claude, model: test-coder }',
      '  crew.reviewer: { adapter: claude, model: test-reviewer }',
      'playbooks:',
      '  review: { from: "test:review", roles: { coder: crew.coder, reviewer: crew.reviewer } }',
      `  ${id}: { from: "test:${id}", roles: {} }`,
      '',
    ].join('\n'));
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });

    const disposition = 'Rebutted all findings using the examples in the committed policy.';
    const earlierRounds = [
      { model: 'test-reviewer', guard: 'hasFindings', text: 'The boundary case needs to be checked.' },
      { model: 'test-coder', guard: 'rejectedAll', text: disposition },
      { model: 'test-reviewer', guard: 'hasFindings', text: 'The boundary case remains unresolved.' },
      { model: 'test-coder', guard: 'rejectedAll', text: disposition },
    ];
    const steps = [
      ...(verdict === 'clean' ? [] : earlierRounds),
      ...(restore ? [{ model: 'test-reviewer', guard: 'needsBossReply', text: question }] : []),
      { model: 'test-reviewer', guard: transitions[verdict].guard, text: assessment.reviewerOutput },
    ];
    const playerPrompts: string[] = [];
    const childResults: PlaybookCallResult[] = [];
    const parentStates: string[] = [];
    const investigations: string[] = [];
    const guards = new Map(steps.map(({ text, guard }) => [text, guard]));
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result: string;
        if (options?.model === 'test-coder' || options?.model === 'test-reviewer') {
          const next = steps[playerPrompts.length];
          expect(options.model).toBe(next?.model);
          if (next === undefined) throw new Error('Unexpected additional review exchange');
          expect(prompt).toContain(`> Original request: ${request}`);
          playerPrompts.push(prompt);
          result = next.text;
        } else if (prompt.startsWith('You are the session Captain, investigating one run for Boss.')) {
          investigations.push(prompt);
          result = 'The caller stopped because the assessment found conflicting rules for the requested use.';
        } else if (prompt.includes('Check whether existing instructions already answer')) {
          result = '{"instructionIndex":null}';
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          result = '{"action":"deliver"}';
        } else if (prompt.includes('An action just settled for the current Boss turn')) {
          result = playerPrompts.length < steps.length ? question : 'The review assessment has arrived.';
        } else if (prompt.includes('Classify the following Boss message')) {
          result = '{"type":"BOSS_REPLY"}';
        } else if (prompt.includes('This is hidden control work.')) {
          const reply = /just produced this output:\n\n```\n([\s\S]*?)\n```/.exec(prompt)?.[1];
          const guard = reply === undefined ? undefined : guards.get(reply);
          if (guard === undefined) throw new Error(`Unexpected adjudication: ${reply ?? prompt.slice(0, 150)}`);
          result = JSON.stringify({ guard });
        } else {
          throw new Error(`Unexpected model call: ${prompt.slice(0, 150)}`);
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'review-routing-conversation',
          usage: { toolUses: 0 }, durationMs: 1,
        });
      }
    }

    const open = async (mode: 'new' | 'continue', sessionId?: string) => {
      const host = await openSessionHost({
        store, mode, sessionId, config, cwd, loadModule, adapterImports: { claude: async () => Adapter },
        observers: [{ onRecord(record) {
          if (record.type !== 'captain_telemetry' || record.topic !== 'playbook.trace') return;
          const trace = record.payload;
          if (trace.playbookId !== id) return;
          if (trace.type === 'playbook.call.finished' && trace.payload.result.status === 'ok') {
            childResults.push(trace.payload.result);
          }
          if (trace.type === 'fsm.transition') parentStates.push(trace.payload.state.stateId);
        } }],
      });
      hosts.push(host);
      return host;
    };

    let host = await open('new');
    let settled = await host.handleBossTurn(`/${id} ${request}`);
    if (restore) {
      const exchangesBeforeRestore = steps.length - 1;
      expect(settled.snapshot.frames?.map((frame) => [frame.playbookId, frame.runtime.state.stateId])).toEqual([
        [id, 'assess'], ['review', 'awaitBossReply'],
      ]);
      expect(playerPrompts).toHaveLength(exchangesBeforeRestore);
      expect(childResults).toEqual([]);
      const { sessionId } = host;
      await host.dispose();
      host = await open('continue', sessionId);
      expect(playerPrompts).toHaveLength(exchangesBeforeRestore);
      settled = await host.handleBossTurn(answer);
      expect(playerPrompts).toHaveLength(steps.length);
      expect(playerPrompts.at(-1)).toContain(answer);
    }

    expect(playerPrompts).toHaveLength(steps.length);
    expect(childResults).toHaveLength(1);
    const [child] = childResults;
    const stateId = transitions[verdict].stateId;
    expect(child).toMatchObject({
      status: 'ok', playbookId: 'review',
      terminal: { stateId, kind: 'success', description: reviewMachine.states[stateId].description },
    });
    expect(child?.status === 'ok' ? child.output : undefined).toEqual(assessment);
    expect(parentStates.at(-1)).toBe(destination);
    expect(parentStates).not.toContain('childError');
    expect(settled.effectLedger.boundaries.at(-1)).toMatchObject({
      playbookId: 'review', roleId: 'reviewer', finalText: assessment.reviewerOutput,
      physicalReceipt: { classification: 'unchanged', after: { head } },
    });
    expect(await git('rev-parse', 'HEAD')).toBe(head);
    if (verdict === 'blocked' && id === 'clean-only') {
      const action = host.listShellActions().find(({ id }) => id.startsWith('investigate:'));
      expect(action?.label).toBe('Investigate the ended /clean-only run');
      if (!restore && action !== undefined) {
        await host.submitShellAction(action.id);
        expect(investigations).toHaveLength(1);
        expect(investigations[0]).toContain('Waiting for the independent assessment. — nested run of /review, returned ok');
        expect(investigations[0]).toContain(JSON.stringify(assessment.reviewerOutput));
        expect(playerPrompts).toHaveLength(steps.length);
        expect(childResults).toHaveLength(1);
      }
    }
    await host.dispose();
  } finally {
    await Promise.all(hosts.map((host) => host.dispose()));
    await rm(dir, { recursive: true, force: true });
  }
}, 90_000);
