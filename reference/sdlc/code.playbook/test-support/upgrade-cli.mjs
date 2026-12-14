// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEvent } from '@sublang/cligent';

// Run the installed CLI and the real Captain. Only readiness and the provider
// transport are scripted. A question on each answer leaves a new safe wait.
export async function turn(runPlaybookCli, root, command, sessionId, number) {
  const calls = [];
  const task = 'Design the copper bridge.';
  const answer = 'Use copper option ' + number + '.';
  let proposals = command === 'decide' && !sessionId;
  class Adapter {
    agent = 'claude-code';
    async isAvailable() { return true; }
    async *run(prompt, { model, resume }) {
      calls.push({ prompt, model, resume });
      let result;
      if (model === 'reviewer-model') result = 'Reviewer proposal';
      else if (model === 'coder-model') {
        result = proposals ? 'Coder proposal' : 'Approve checkpoint ' + number + '?';
        proposals = false;
      } else if (prompt.includes('Select exactly one action from the closed set')) {
        result = '{"action":"deliver"}';
      } else if (prompt.includes('An action just settled for the current Boss turn')) {
        result = 'Waiting for an answer.';
      } else if (prompt.includes('Check whether existing instructions already answer')) {
        result = 'null';
      } else if (prompt.includes('Classify the following Boss message')) {
        result = '{"type":"BOSS_REPLY"}';
      } else if (prompt.includes('This is hidden control work.')) {
        result = JSON.stringify({ guard: prompt.includes('Approve checkpoint') ? 'needsBossReply' : 'proposed' });
      } else throw new Error('Unexpected Captain request: ' + prompt.slice(0, 180));
      yield createEvent('done', this.agent, {
        status: 'success', result, usage: { toolUses: 0 }, durationMs: 1,
        resumeToken: model + '-token-' + number,
      }, 'fixture');
    }
  }

  let stdout = '', stderr = '';
  const { code } = await runPlaybookCli({
    argv: ['run', '--json', ...(sessionId ? ['--session', sessionId, answer] : ['/' + command + ' ' + task])],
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
  const [, , installation, root, command, sessionId, number] = process.argv;
  const entry = join(installation, 'reference/sdlc/code.playbook/bin/playbook.js');
  const { runPlaybookCli } = await import(pathToFileURL(entry).href);
  console.log(JSON.stringify(await turn(runPlaybookCli, root, command, sessionId, Number(number ?? 1))));
}
