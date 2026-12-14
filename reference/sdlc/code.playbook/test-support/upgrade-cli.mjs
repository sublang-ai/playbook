// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEvent } from '@sublang/cligent';
import { questionResult } from './upgrade-questions.mjs';

// Run the installed CLI and the real Captain. Only readiness and the provider
// transport are scripted. A question on each answer leaves a new safe wait.
export async function turn(runPlaybookCli, root, command, sessionId, number, { scenario, text, action, recover } = {}) {
  const calls = [];
  const task = 'Design the copper bridge.';
  const answer = 'Use copper option ' + number + '.';
  let proposals = command === 'decide' && !sessionId;
  function respond(model, prompt) {
    if (scenario === 'nested' || scenario === 'cohort') {
      const response = questionResult({ scenario, model, prompt, number, root });
      if (response !== undefined) return response;
    }
    if (model === 'reviewer-model') return 'Reviewer proposal';
    if (model === 'coder-model') {
      const result = proposals ? 'Coder proposal' : 'Approve checkpoint ' + number + '?';
      proposals = false;
      return result;
    }
    if (prompt.startsWith('You are Captain preparing an interrupted playbook')) {
      return JSON.stringify({ status: 'blocked', summary: 'Wait for explicit retry.' });
    }
    if (prompt.includes('Select exactly one action from the closed set')) return JSON.stringify(action ?? { action: 'deliver' });
    if (prompt.includes('An action just settled for the current Boss turn')) return 'Waiting for an answer.';
    if (prompt.includes('Check whether existing instructions already answer')) return '{"instructionIndex":null}';
    if (prompt.includes('Classify the following Boss message')) return '{"type":"BOSS_REPLY"}';
    if (prompt.includes('This is hidden control work.')) {
      return JSON.stringify({ guard: prompt.includes('Approve checkpoint') ? 'needsBossReply' : 'proposed' });
    }
    throw new Error('Unexpected Captain request: ' + prompt.slice(0, 180));
  }

  class Adapter {
    agent = 'claude-code';
    async isAvailable() { return true; }
    async *run(prompt, { model, resume }) {
      calls.push({ prompt, model, resume });
      if (scenario === 'interrupt' && !recover && model === 'coder-model') {
        if (process.argv[1] !== fileURLToPath(import.meta.url)) throw new Error('Expected a separate writer');
        if (sessionId) writeFileSync(join(root, 'repo', 'work.txt'), 'work before interruption');
        process.kill(process.pid, 'SIGKILL');
      }
      if ((scenario === 'fail-captain' && prompt.startsWith('FAIL_CAPTAIN_STEP')) ||
          (scenario === 'fail-player' && !proposals && model === 'coder-model')) {
        yield createEvent('done', this.agent, {
          status: 'error', error: 'Fixture stopped', usage: { toolUses: 0 }, durationMs: 1,
        }, 'fixture');
        return;
      }
      const result = respond(model, prompt);
      yield createEvent('done', this.agent, {
        status: 'success', result, usage: { toolUses: 0 }, durationMs: 1,
        resumeToken: model + '-token-' + number,
      }, 'fixture');
    }
  }

  const args = sessionId
    ? ['--session', sessionId, recover ? '--retry-uncertain' : text ?? answer]
    : [text ?? '/' + command + ' ' + task];
  // Lose the recovering host after it publishes the new attempt but
  // before it can settle the report. Leave the real store for the next CLI.
  let sessionStore;
  if (recover && scenario === 'interrupt') {
    const { createCaptainSessionStore } = await import('../bin/session-store.js');
    const store = createCaptainSessionStore({ sessionsDir: join(root, 'sessions') });
    sessionStore = {
      ...store,
      async acquire(id) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          async beginRetry(marker) {
            await lease.beginRetry(marker);
            process.kill(process.pid, 'SIGKILL');
          },
        };
      },
    };
  }
  let stdout = '', stderr = '';
  const { code } = await runPlaybookCli({
    sessionStore,
    argv: ['run', '--json', ...args],
    userConfigPath: join(root, 'config.yaml'),
    cwd: join(root, 'repo'),
    env: { SPEX_HOME: root, HOME: root, ANTHROPIC_API_KEY: 'fixture' },
    adapterImports: { claude: async () => Adapter },
    getAgentRuntimeReadiness: async () => [],
    stdout: { write(text) { stdout += text; return true; } },
    stderr: { write(text) { stderr += text; return true; } },
  });
  return { code, stdout, stderr, calls };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , installation, root, command, args] = process.argv;
  const options = JSON.parse(args);
  const entry = join(installation, 'reference/sdlc/code.playbook/bin/playbook.js');
  const { runPlaybookCli } = await import(pathToFileURL(entry).href);
  console.log(JSON.stringify(await turn(runPlaybookCli, root, command, options.sessionId, options.number ?? 1, options)));
}
