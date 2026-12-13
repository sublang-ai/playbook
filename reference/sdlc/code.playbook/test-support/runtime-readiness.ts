// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGENT_RUNTIME_TARGETS,
  type AgentRuntimeName,
  type AgentRuntimeReadiness,
  type RuntimeRepairGuidance,
  type RuntimeTarget,
} from '@sublang/cligent';

const manifestPath = fileURLToPath(new URL('../../../../package.json', import.meta.url));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
export const runningPackageSpec = `${manifest.name}@${manifest.version}`;
export const playbookHost = {
  kind: 'host', owner: manifest.name, path: dirname(manifestPath),
} as const;

type Observation = {
  installed?: string;
  diagnostic?: string;
  guidance?: RuntimeRepairGuidance;
};

export function runtimeVerdict(
  target: RuntimeTarget,
  state: AgentRuntimeReadiness['state'],
  { installed, diagnostic, guidance }: Observation = {},
): AgentRuntimeReadiness {
  const refused = state === 'missing' || state === 'unsupported';
  return {
    state,
    target,
    ...(installed ? { installed } : {}),
    repair: {
      spec: target.repairSpec,
      steps: target.steps ?? [],
      guidance: guidance ?? (refused ? playbookHost : { kind: 'none', reason: 'ready' }),
    },
    ...(refused ? { diagnostic: diagnostic ?? `${target.package} unavailable. Repair ${playbookHost.path}.` } : {}),
  };
}

export function runtimeVerdicts(
  adapter: AgentRuntimeName,
  state: AgentRuntimeReadiness['state'],
  options?: Observation,
): AgentRuntimeReadiness[] {
  return AGENT_RUNTIME_TARGETS[adapter].map(target => runtimeVerdict(target, state, options));
}
