// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { defaultAgentModels } from '@sublang/cligent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { selectSeedLineup } from './bin/launch-config.js';
import { seedConfigText } from './seed-config.js';

// Unset, the installed Cligent answers; set, it also returns this child model.
const cligent = vi.hoisted(() => ({ childModel: undefined as string | undefined }));
vi.mock('@sublang/cligent', async importOriginal => {
  const actual = await importOriginal<typeof import('@sublang/cligent')>();
  return {
    ...actual,
    defaultAgentModels: (...args: Parameters<typeof defaultAgentModels>) => ({
      ...actual.defaultAgentModels(...args),
      ...(cligent.childModel === undefined ? {} : { subagentModel: cligent.childModel }),
    }),
  };
});

describe('model selection in the public seed', () => {
  const env = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' };
  const homes: string[] = [];
  afterEach(async () => { cligent.childModel = undefined; await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true }))); });

  it.each([
    ['both', { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' }],
    ['Claude only', { ANTHROPIC_API_KEY: 'a' }],
    ['Codex only', { OPENAI_API_KEY: 'o' }],
    ['neither', {}],
  ])('keeps installation, credentials and runtime repair guidance in the %s seed', (_label, seedEnv) => {
    const { text } = seedConfigText({ env: seedEnv, homeDir: '/unused/credentials', modelEnv: {} });
    expect(text).toContain('Playbook installs the Claude Code and Codex SDKs with its own package.');
    expect(text).toContain('Supply credentials separately: sign in with the vendor CLI or set');
    expect(text).toContain('ANTHROPIC_API_KEY for Claude and OPENAI_API_KEY or CODEX_ACCESS_TOKEN for Codex.');
    expect(text).toContain("follow the launcher's runtime repair report");
    expect(text).toContain('Optional OpenCode users supply its SDK and, for managed servers, its CLI.');
    expect(text).not.toContain('npm install -g');
  });

  it.each([
    ['both', env],
    ['Claude only', { ANTHROPIC_API_KEY: 'a' }],
    ['Codex only', { OPENAI_API_KEY: 'o' }],
    ['neither', {}],
  ])('seeds no subagent model or effort with %s credentials (DR-127)', (_label, seedEnv) => {
    const { captain, players } = parse(seedConfigText({ env: seedEnv, homeDir: '/unused/credentials', modelEnv: {} }).text);
    for (const agent of [captain, ...Object.values(players)]) {
      expect(agent).toHaveProperty('model');
      expect(agent).not.toHaveProperty('subagentModel');
      expect(agent).not.toHaveProperty('subagentEffort');
    }
  });

  it('seeds no subagent model when Cligent returns one beside the primary (DR-127)', () => {
    cligent.childModel = 'cligent-child';
    const { lineup, reviewer } = selectSeedLineup(env, '/unused/credentials', {});
    const { text } = seedConfigText({ env, homeDir: '/unused/credentials', modelEnv: {} });
    const { captain, players } = parse(text);
    const carrying = (agents: object[]) => agents.filter(agent => 'subagentModel' in agent);
    expect([lineup.adapter, reviewer.adapter]).toEqual(['claude', 'codex']);
    expect({
      lineup: carrying([lineup, reviewer]),
      seedText: carrying([captain, ...Object.values<object>(players)]),
    }).toEqual({ lineup: [], seedText: [] });
    expect(text).not.toContain('cligent-child');
  });

  it('keeps the adapter lineup when a host supplies a separate custom Claude route', () => {
    const { captain, players } = parse(seedConfigText({
      env, homeDir: '/unused/credentials', modelEnv: { ANTHROPIC_BASE_URL: 'https://provider.example' },
    }).text);
    expect(captain.adapter).toBe('claude');
    expect(captain).not.toHaveProperty('model');
    expect(players['dev.reviewer']).toMatchObject({ adapter: 'codex', model: 'gpt-6-astra' });
  });

  it('reads the custom Codex provider from a local user home or an explicitly scoped server seat', async () => {
    const home = await mkdtemp(join(tmpdir(), 'playbook-seed-'));
    homes.push(home);
    const codexHome = join(home, '.codex');
    await mkdir(codexHome);
    await writeFile(join(codexHome, 'config.toml'), 'model_provider = "azure"\n');
    const unscoped = parse(seedConfigText({ env, homeDir: home, modelEnv: {} }).text);
    expect(unscoped.players['dev.reviewer']).toMatchObject({ model: 'gpt-6-astra' });
    for (const options of [{ env, homeDir: home }, { env, homeDir: '/unused/credentials', modelEnv: {}, modelHome: home },
      { env, homeDir: '/unused/credentials', modelEnv: {}, modelHome: { codexHome } }]) {
      const { captain, players } = parse(seedConfigText(options).text);
      expect(captain).toMatchObject({ adapter: 'claude', model: 'claude-fable-5-2' });
      expect(players['dev.reviewer'].adapter).toBe('codex');
      expect(players['dev.reviewer']).not.toHaveProperty('model');
    }
  });
});
