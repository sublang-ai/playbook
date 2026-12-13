// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';

// DR-120: the candidate alone must supply both default SDKs. In particular,
// never carry the checkout's locked SDK versions into the consumer install.
export function candidateInstallArgs(tarball: string, prefix?: string): string[] {
  return [
    'install',
    ...(prefix === undefined ? ['--no-package-lock'] : ['-g', '--prefix', prefix]),
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--prefer-offline',
    tarball,
  ];
}

export function verifyInstalledRuntimes(
  installRoot: string,
  installedPlaybook: string,
  requireNestedCligent = false,
): void {
  // Evaluate from Playbook's package directory so ESM selects the same Cligent
  // as the installed host. Probing that copy also checks SDK loading and native
  // executables without credentials or an agent call; directory presence alone
  // cannot establish readiness. Do not let an ancestor outside the isolated
  // installation satisfy either dependency.
  execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import { realpathSync } from 'node:fs';
    import { join, sep } from 'node:path';
    import { fileURLToPath } from 'node:url';
    const root = realpathSync(${JSON.stringify(installRoot)});
    const playbook = realpathSync(${JSON.stringify(installedPlaybook)});
    const boundary = ${requireNestedCligent ? 'playbook' : 'root'};
    const inside = path => realpathSync(path).startsWith(boundary + sep);
    const cligentPath = realpathSync(fileURLToPath(import.meta.resolve('@sublang/cligent')));
    if (!inside(cligentPath)) {
      throw new Error('Playbook resolved Cligent outside its installation: ' + cligentPath);
    }
    const { getAgentRuntimeReadiness } = await import('@sublang/cligent');
    for (const [agent, sdk] of [
      ['claude', '@anthropic-ai/claude-agent-sdk'],
      ['codex', '@openai/codex-sdk'],
    ]) {
      const verdicts = await getAgentRuntimeReadiness(agent);
      if (verdicts.length !== 1 || verdicts[0].target.package !== sdk) {
        throw new Error('Unexpected ' + agent + ' runtime verdicts: ' + JSON.stringify(verdicts));
      }
      const verdict = verdicts[0];
      if (!['satisfied', 'untested', 'unknown'].includes(verdict.state)) {
        throw new Error(sdk + ': ' + (verdict.diagnostic ?? JSON.stringify(verdict)));
      }
      if (!verdict.resolvedFrom || !inside(join(verdict.resolvedFrom, sdk))) {
        throw new Error(sdk + ' resolved outside the candidate installation: ' + verdict.resolvedFrom);
      }
    }
  `], {
    cwd: installedPlaybook,
    encoding: 'utf8',
    timeout: 30_000,
    stdio: 'pipe',
  });
}
