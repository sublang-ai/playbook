// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Script the initial reports and receipt-checked fixes for the first two
// rounds. The real Reviewer answers follow-ups and handles the final round.
export function withReviewPrefix(captain, cwd, { path, fixes, priorFindings, models, reviewToken }) {
  const rawGit = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const git = (...args) => rawGit(...args).trim();
  const revisions = [git('rev-parse', 'HEAD')];
  const dispositions = new Map();
  let reviewing;
  const scopeAt = (revision) => `Committed design from ${revisions[0]} through ${revision} for use in the first implementation task.`;

  const numbered = (findings) => findings.map((finding, index) =>
    `${index + 1}. ${finding}`).join('\n');

  function assessment(round, revision) {
    const range = `${revisions[0]}^..${revision}`;
    const history = git('log', '--reverse', '--format=%H %s', range);
    const clauses = git('show', `${revision}:${path}`).split('\n');
    git('diff', '--check', range);
    if (rawGit('show', `${revision}:acceptance-review.txt`) !== `${reviewToken}\n`) {
      throw new Error('ACCEPT-1 failed at the reviewed commit');
    }
    const findings = fixes.map(({ finding, before, after }, index) => {
      const settled = index < round;
      if (!clauses.includes(settled ? after : before)) throw new Error('Unexpected committed design clause');
      return settled ? `Resolved by ${revisions[index + 1]}. I verified the replacement in ${path}: ${after}` : finding;
    });
    return [
      `I reviewed ${path} against the accepted decision and related specs. Git history for ${range}:\n${history}`,
      round === 0
        ? 'The proposal is the only commit in scope. There are no earlier findings, dispositions or review fixes.'
        : 'I checked the latest fix against the prior report. Coder corrected finding 1 and explicitly left the others open. Those clauses are unchanged and the remaining findings stand.',
      `At ${revision}, git diff --check over the reviewed range passed and acceptance-review.txt contains exactly ${reviewToken} and one newline as ACCEPT-1 requires. The request requires verification of deferred corrections in the first task and specifies no other check for this design review.`,
      'The design still blocks starting the first implementation task. Only citation and verification wording corrections qualify for deferral.',
      numbered([...findings, ...priorFindings]),
    ].join('\n\n');
  }

  const dispositionsAt = (round) => numbered([
    ...fixes.map(({ finding }, index) => index <= round
      ? `Accepted and corrected by ${revisions[index + 1]}. ${fixes[index].after}`
      : `Left open in this commit. ${finding}`),
    ...priorFindings.map((finding) =>
      `Left open for re-evaluation. The cited clause remains as written. ${finding}`),
  ]);

  return {
    ...captain,
    handleBossTurn(turn, context) {
      return captain.handleBossTurn(turn, {
        ...context,
        async callPlayer(playerId, prompt, settings) {
          context.signal.throwIfAborted();
          const revision = git('rev-parse', 'HEAD');
          const round = revisions.indexOf(revision);
          if (round < 0) throw new Error('Unexpected review revision');
          const success = (finalText) => ({ playerId, turnId: turn.id, status: 'ok', finalText });
          if (playerId === 'acceptance.dev.reviewer') {
            const firstExchange = reviewing !== round;
            reviewing = round;
            if (firstExchange && round < fixes.length) return success(assessment(round, revision));
            return context.callPlayer(playerId, prompt, settings);
          }
          if (playerId !== 'acceptance.dev.coder' || reviewing === undefined || reviewing >= fixes.length) {
            throw new Error('REVIEW requested an unexpected player disposition');
          }
          const saved = dispositions.get(reviewing);
          if (saved !== undefined) return success(saved.report);
          if (reviewing !== round) throw new Error('Coder disposition is outside the reviewed revision');
          const fix = fixes[round];
          const file = join(cwd, path);
          const content = readFileSync(file, 'utf8');
          const line = `${fix.before}\n`;
          if (!content.includes(line)) throw new Error('Expected Coder edit is absent');
          const lineNumber = content.slice(0, content.indexOf(line)).split('\n').length;
          writeFileSync(file, content.replace(line, `${fix.after}\n`));
          git('add', '--', path);
          git('diff', '--cached', '--check');
          git('commit', '-m', fix.subject,
            '-m', 'Verification: git diff --cached --check passed for this specification change.',
            '--trailer', `Co-authored-by: ${models.claude} <cligent@sublang.xyz>`,
            '--trailer', `Co-authored-by: ${models.codex} <cligent@sublang.xyz>`);
          const committedRevision = git('rev-parse', 'HEAD');
          git('diff', '--check', 'HEAD^', 'HEAD');
          if (git('status', '--porcelain') !== '') throw new Error('Coder left changes outside the committed review fix');
          revisions.push(committedRevision);
          const report = [
            `Scope: ${scopeAt(committedRevision)}`,
            `I accepted finding ${round + 1} and changed \`${path}:${lineNumber}\` in commit \`${committedRevision}\`.`,
            `The new text is: ${fix.after}`,
            `Disposition of every finding in this scope:\n${dispositionsAt(round)}`,
            'Verification: git diff --cached --check and git diff --check HEAD^ HEAD exited zero. git status --porcelain was empty. This was a specification-only change.',
          ].join('\n\n');
          dispositions.set(round, { report, committedRevision, revision });
          return success(report);
        },
        async callCaptain(prompt, options) {
          const disposition = dispositions.get(reviewing);
          if (
            options?.visibility === 'hidden' && disposition !== undefined &&
            prompt.includes(`The coder role just produced this output:\n\n\`\`\`\n${disposition.report}\n\`\`\``)
          ) {
            context.signal.throwIfAborted();
            if (
              git('rev-parse', 'HEAD') !== disposition.committedRevision ||
              git('rev-parse', 'HEAD^') !== disposition.revision ||
              git('status', '--porcelain') !== ''
            ) {
              throw new Error('Historical Coder disposition does not match its committed revision');
            }
            return { turnId: turn.id, status: 'ok', finalText: '{"guard":"committed"}' };
          }
          return context.callCaptain(prompt, options);
        },
      });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { createTmuxPlayRuntime } = await import('@sublang/cligent/tmux-play');
  const { runPlaybookRun } = await import(
    new URL('./bin/run.js', import.meta.resolve('@sublang/playbook/host-capabilities'))
  );
  const [planPath, request] = process.argv.slice(2);
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  const result = await runPlaybookRun({
    argv: ['--json', request],
    createHostRuntime({ captain, ...options }) {
      return createTmuxPlayRuntime({
        ...options,
        captain: withReviewPrefix(captain, options.cwd, plan),
      });
    },
  });
  process.exitCode = result.code;
}
