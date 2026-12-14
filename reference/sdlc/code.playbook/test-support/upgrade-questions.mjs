// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REVIEW_QUESTION = 'May the reviewer accept the copper bridge?';
export const CODER_QUESTION = 'Which copper design should the coder propose?';
export const PROPOSAL_QUESTION = 'Which copper design should the reviewer propose?';

export function questionResult({ scenario, model, prompt, number, root }) {
  if (model === 'captain-model' && prompt.includes('This is hidden control work.')) {
    const output = /```\n([\s\S]*?)\n```/.exec(prompt)?.[1];
    const guard = output?.startsWith('Fixture commit:') ? 'directCommit'
      : output === 'Fixture review: clean.' ? 'noFindings'
      : output?.startsWith('Fixture proposal:') ? 'proposed'
      : output?.endsWith('?') ? 'needsBossReply' : undefined;
    if (!guard) throw new Error('Unexpected question fixture output: ' + output);
    return JSON.stringify({ guard });
  }
  if (scenario === 'nested') {
    if (model === 'coder-model') {
      if (number !== 1) throw new Error('Completed Coder work repeated after upgrade');
      // Only the published writer starts this step, in the scratch repository.
      const cwd = join(root, 'repo');
      writeFileSync(join(cwd, 'bridge.txt'), 'Copper bridge accepted by the fixture.\n');
      execFileSync('git', ['add', 'bridge.txt'], { cwd });
      execFileSync('git', ['commit', '-qm', 'fixture bridge'], { cwd });
      return 'Fixture commit: completed the copper bridge.';
    }
    if (model === 'reviewer-model') return number === 1 ? REVIEW_QUESTION : 'Fixture review: clean.';
  }
  if (scenario === 'cohort') {
    if (model === 'captain-model' && prompt.includes('Classify the following Boss message')) {
      return JSON.stringify({ type: 'BOSS_REPLY', ...(number === 2 ? { questionId: 'askCoderProposal' } : {}) });
    }
    if (model === 'coder-model') {
      if (prompt.includes("Synthesize your independent proposal with Reviewer's proposal below.")) return 'Approve checkpoint ' + number + '?';
      if (number === 1) return CODER_QUESTION;
      if (number === 2) return 'Fixture proposal: coder prefers copper arches.';
      return 'Approve checkpoint ' + number + '?';
    }
    if (model === 'reviewer-model') {
      return number === 1 && !prompt.includes('Reviewer has enough context.')
        ? PROPOSAL_QUESTION : 'Fixture proposal: reviewer prefers copper trusses.';
    }
  }
  return undefined;
}
