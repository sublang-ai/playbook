// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import branchEntry from '../../branch/playbooks/branch/branch.playbook/branch.registry.js';
import decideEntry from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import devEntry from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import inspectEntry from '../../inspect/playbooks/inspect/inspect.playbook/inspect.registry.js';
import prEntry from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';
import reviewEntry from '../../review/playbooks/review/review.playbook/review.registry.js';
import * as launchConfig from './bin/launch-config.js';
import * as launcher from './bin/playbook.js';
import { executionConfigFromPlan } from './bin/run.js';
import codeEntry from '../../code/playbooks/code/code.playbook/code.registry.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function entry(
  id: string,
  requiredRoleIds: string[],
  command = id,
  concurrentRoleSets: string[][] = [],
  artifactSchema = 3,
  runtimeProfile: unknown = { kind: 'bespoke', artifactSchema },
) {
  return {
    id,
    command,
    intent: `${id} intent`,
    artifactSchema,
    runtimeProfile,
    requiredRoleIds,
    concurrentRoleSets,
    validateOptions: () => ({}),
    createRuntime: () => ({}),
  };
}

function moduleLoader(entries: Record<string, ReturnType<typeof entry>>) {
  return async (specifier: string) => {
    const value = entries[specifier];
    if (value === undefined) throw new Error(`missing ${specifier}`);
    return { default: value };
  };
}

function oneRoleConfig() {
  return {
    captain: 'claude',
    players: { 'dev.coder': 'codex' },
    playbooks: {
      code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
    },
  };
}

async function writeSessionsConfig(configPath: string, sessions?: string) {
  await mkdir(dirname(configPath), { recursive: true });
  const source =
    sessions === undefined
      ? '{}\n'
      : `sessions: ${JSON.stringify(sessions)}\n`;
  await writeFile(configPath, source, 'utf8');
  return source;
}

function structuralProjection(plan: any) {
  const fixed = (agent: any) => ({
    adapter: agent.adapter,
    ...(agent.instruction === undefined
      ? {}
      : { instruction: agent.instruction }),
    ...(agent.permissions === undefined
      ? {}
      : { permissions: agent.permissions }),
  });
  return {
    schemaVersion: 1,
    captain: fixed(plan.captain),
    players: plan.players.map(({ id, agent }: any) => ({ id, ...fixed(agent) })),
    catalog: Object.fromEntries(
      Object.entries(plan.catalog).map(([id, item]: any) => [
        id,
        {
          id: item.id,
          from: item.from,
          manifestCommand: item.manifestCommand,
          command: item.command,
          intent: item.intent,
          artifactSchema: item.artifactSchema,
          requiredRoleIds: item.requiredRoleIds,
          concurrentRoleSets: item.concurrentRoleSets,
          roles: Object.fromEntries(
            Object.entries(item.roles).map(([role, binding]: any) => [
              role,
              { playerId: binding.playerId },
            ]),
          ),
          options: item.options,
        },
      ]),
    ),
  };
}

describe('sessions locator bootstrap (PBCLI-78)', () => {
  it('keeps the unset locator under Spex home', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-default-'));
    tempDirs.push(root);
    const configPath = join(root, 'config', 'playbook.config.yaml');
    await writeSessionsConfig(configPath);

    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        env: { SPEX_HOME: join(root, 'spex-home') },
        homeDir: join(root, 'home'),
      }),
    ).toBe(join(root, 'spex-home', 'sessions'));
    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        env: {},
        homeDir: join(root, 'home'),
      }),
    ).toBe(
      join(root, 'home', '.spex', 'sessions'),
    );
  });

  it('expands only the current-user tilde forms', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-tilde-'));
    tempDirs.push(root);
    const configPath = join(root, 'config', 'playbook.config.yaml');
    const homeDir = join(root, 'home');

    await writeSessionsConfig(configPath, '~');
    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        homeDir,
      }),
    ).toBe(homeDir);

    await writeSessionsConfig(configPath, '~/shared/sessions');
    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        homeDir,
      }),
    ).toBe(join(homeDir, 'shared', 'sessions'));

    await writeSessionsConfig(configPath, '~//shared/sessions');
    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        homeDir,
      }),
    ).toBe(join(homeDir, 'shared', 'sessions'));

    for (const sessions of ['~peer', '~peer/sessions']) {
      await writeSessionsConfig(configPath, sessions);
      await expect(
        Promise.resolve().then(() =>
          launchConfig.resolveLaunchSessionsDir({
            userConfigPath: configPath,
            homeDir,
          }),
        ),
      ).rejects.toThrow();
    }
  });

  it(
    'preserves absolute spelling and anchors every relative form to the primary config',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-paths-'));
      tempDirs.push(root);
      const configPath = join(root, 'config', 'playbook.config.yaml');
      const primaryDir = dirname(configPath);
      const absolute = `${root}/absolute/../sessions`;

      await writeSessionsConfig(configPath, absolute);
      expect(
        await launchConfig.resolveLaunchSessionsDir({
          userConfigPath: configPath,
        }),
      ).toBe(absolute);

      for (const sessions of ['./dot-relative', 'bare-relative']) {
        await writeSessionsConfig(configPath, sessions);
        expect(
          await launchConfig.resolveLaunchSessionsDir({
            userConfigPath: configPath,
          }),
        ).toBe(join(primaryDir, sessions));
      }
    },
  );

  it(
    'applies overlays in order from the primary anchor without rewriting inputs',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-overlay-'));
      tempDirs.push(root);
      const configPath = join(root, 'config', 'playbook.config.yaml');
      const firstOverlayPath = join(root, 'overlays', 'first.yaml');
      const lastOverlayPath = join(root, 'elsewhere', 'last.yaml');
      const primary = await writeSessionsConfig(configPath, 'primary');
      const firstOverlay = 'sessions: "first"\n';
      const lastOverlay = 'sessions: "../last"\n';
      await mkdir(dirname(firstOverlayPath), { recursive: true });
      await mkdir(dirname(lastOverlayPath), { recursive: true });
      await writeFile(firstOverlayPath, firstOverlay, 'utf8');
      await writeFile(lastOverlayPath, lastOverlay, 'utf8');

      expect(
        await launchConfig.resolveLaunchSessionsDir({
          userConfigPath: configPath,
          overlayPaths: [firstOverlayPath, lastOverlayPath],
        }),
      ).toBe(join(root, 'last'));
      expect(await readFile(configPath, 'utf8')).toBe(primary);
      expect(await readFile(firstOverlayPath, 'utf8')).toBe(firstOverlay);
      expect(await readFile(lastOverlayPath, 'utf8')).toBe(lastOverlay);
    },
  );

  it('lets an injected directory precede an invalid configured locator', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-injected-'));
    tempDirs.push(root);
    const configPath = join(root, 'config', 'playbook.config.yaml');
    const sessionsDir = join(root, 'injected');
    await writeSessionsConfig(configPath, '~peer');

    expect(
      await launchConfig.resolveLaunchSessionsDir({
        userConfigPath: configPath,
        sessionsDir,
      }),
    ).toBe(sessionsDir);
  });

  it(
    'does not prepare or traverse unrelated roots for selected bootstrap',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'playbook-sessions-selected-'));
      tempDirs.push(root);
      const configPath = join(root, 'config', 'playbook.config.yaml');
      await mkdir(dirname(configPath), { recursive: true });
      const source = [
        'sessions: selected-sessions',
        'playbooks:',
        '  poisoned: { players: { retired: missing-profile } }',
        '',
      ].join('\n');
      await writeFile(configPath, source, 'utf8');
      const onNotice = vi.fn();

      expect(
        await launchConfig.resolveLaunchSessionsDir({
          userConfigPath: configPath,
          preparePrimary: false,
          onNotice,
        }),
      ).toBe(join(dirname(configPath), 'selected-sessions'));
      expect(onNotice).not.toHaveBeenCalled();
      expect(await readFile(configPath, 'utf8')).toBe(source);
      await expect(access(`${configPath}.bak`)).rejects.toThrow();
    },
  );

  it('keeps sessions out of normalized and host projections', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(
      { ...oneRoleConfig(), sessions: './shared-sessions' },
      {
        loadModule: moduleLoader({
          'mod://code': entry('code', ['coder']),
        }),
      },
    );
    const structural = structuralProjection(plan);
    const tmux = launchConfig.projectTmuxConfig(plan);

    expect(plan).not.toHaveProperty('sessions');
    expect(structural).not.toHaveProperty('sessions');
    expect(tmux).not.toHaveProperty('sessions');
    expect(tmux.captain.options).not.toHaveProperty('sessions');
  });
});

describe('shared launch-config plan (PBCLI-47)', () => {
  it('builds detached tagged session agents and an exact tmux projection', async () => {
    const top = {
      captain: { adapter: 'claude', model: 'captain-model' },
      players: {
        'dev.coder': {
          adapter: 'codex',
          model: 'coder-default',
          effort: 'high',
        },
        'dev.reviewer': { adapter: 'claude', instruction: 'Review carefully.' },
      },
      layout: { window: { columns: 120, rows: 42 } },
      notifications: { turn_finished: 'desktop' },
      theme: 'mocha',
      playbooks: {
        code: {
          from: 'mod://code',
          roles: {
            reviewer: 'dev.reviewer',
            coder: { player: 'dev.coder', model: 'coder-for-code' },
          },
          policy: { levels: ['strict'] },
        },
      },
    };
    const plan = await launchConfig.normalizeLaunchPlan(top, {
      loadModule: moduleLoader({
        'mod://code': entry('code', ['coder', 'reviewer']),
      }),
    });

    top.captain.model = 'mutated';
    top.players['dev.coder'].model = 'mutated';
    top.playbooks.code.roles.coder.model = 'mutated';
    top.layout.window.columns = 1;

    expect(plan).toMatchObject({
      schemaVersion: 1,
      captain: {
        adapter: 'claude',
        model: { kind: 'value', value: 'captain-model' },
        effort: { kind: 'provider-default' },
      },
      players: [
        {
          id: 'dev.coder',
          agent: {
            adapter: 'codex',
            model: { kind: 'value', value: 'coder-default' },
            effort: { kind: 'value', value: 'high' },
          },
        },
        {
          id: 'dev.reviewer',
          agent: {
            adapter: 'claude',
            model: { kind: 'provider-default' },
            effort: { kind: 'provider-default' },
            instruction: 'Review carefully.',
          },
        },
      ],
      catalog: {
        code: {
          from: 'mod://code',
          manifestCommand: 'code',
          command: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder', 'reviewer'],
          concurrentRoleSets: [],
          roles: {
            coder: {
              playerId: 'dev.coder',
              model: { kind: 'value', value: 'coder-for-code' },
              effort: { kind: 'value', value: 'high' },
            },
            reviewer: {
              playerId: 'dev.reviewer',
              model: { kind: 'provider-default' },
              effort: { kind: 'provider-default' },
            },
          },
          options: { policy: { levels: ['strict'] } },
        },
      },
      presentation: {
        layout: {
          window: { columns: 120, rows: 42 },
          initialVisible: ['dev.coder', 'dev.reviewer'],
          singlePlayerColumnWeights: [1, 1],
          multiPlayerColumnWeights: [1, 1, 1],
          columnWeights: [1, 1, 1],
        },
        notifications: {
          player_finished: 'off',
          turn_finished: 'desktop',
          turn_aborted: 'off',
        },
        theme: 'mocha',
      },
    });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.players[0].agent.model)).toBe(true);
    expect(Object.isFrozen(plan.catalog.code.options.policy.levels)).toBe(true);
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);

    const tmux = launchConfig.projectTmuxConfig(plan);
    expect(tmux.captain).toMatchObject({
      from: launchConfig.PLAYBOOK_CAPTAIN_MODULE,
      adapter: 'claude',
      model: 'captain-model',
    });
    expect(tmux.captain).not.toHaveProperty('effort');
    expect(tmux.captain.options).toEqual({
      playbooks: {
        code: {
          from: 'mod://code',
          command: 'code',
          roles: plan.catalog.code.roles,
          options: { policy: { levels: ['strict'] } },
        },
      },
      sessionAgents: {
        captain: plan.captain,
        players: {
          'dev.coder': plan.players[0].agent,
          'dev.reviewer': plan.players[1].agent,
        },
      },
      captainAdapter: 'claude',
    });
    expect(tmux.players).toEqual([
      {
        id: 'dev.coder',
        adapter: 'codex',
        model: 'coder-default',
        effort: 'high',
      },
      {
        id: 'dev.reviewer',
        adapter: 'claude',
        // DR-076: a Claude agent delegates by default.
        subagentModel: 'inherit',
        instruction: 'Review carefully.',
      },
    ]);
    expect(launchConfig.projectHostAgent(plan.players[1].agent)).toEqual({
      adapter: 'claude',
      subagentModel: 'inherit',
      instruction: 'Review carefully.',
    });
    expect(tmux.layout).not.toHaveProperty('columnWeights');
    await expect(launchConfig.normalizeHostConfig(tmux)).resolves.toMatchObject({
      layout: plan.presentation.layout,
    });

    tmux.captain.options.playbooks.code.roles.coder.playerId = 'changed';
    tmux.captain.options.sessionAgents.players['dev.coder'].adapter = 'claude';
    expect(plan.catalog.code.roles.coder.playerId).toBe('dev.coder');
    expect(plan.players[0].agent.adapter).toBe('codex');
  });

  it('accepts and projects a schema-3 registry advertisement', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
      loadModule: moduleLoader({
        'mod://code': entry('code', ['coder'], 'code', [], 3, {
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 17 },
        }),
      }),
    });

    const structural = structuralProjection(plan);
    expect(plan.catalog.code.artifactSchema).toBe(3);
    expect(structural.catalog.code.artifactSchema).toBe(3);
    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(oneRoleConfig(), {
        configPath: '/tmp/playbook.config.yaml',
        stored: structural,
      }),
    ).resolves.toMatchObject({
      catalog: { code: { artifactSchema: 3 } },
    });
  });

  it('snapshots every consumed registry member once before validation and projection', async () => {
    const consumed = [
      'id',
      'command',
      'intent',
      'artifactSchema',
      'runtimeProfile',
      'requiredRoleIds',
      'concurrentRoleSets',
      'validateOptions',
      'createRuntime',
    ] as const;
    const reads = Object.fromEntries(consumed.map((key) => [key, 0]));
    const repositoryEntry = { firstPhase: 'new-work' };
    const readEntry = vi.fn();
    const manifest = new Proxy({ ...entry('code', ['coder']), repositoryEntry }, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key in reads) reads[key] += 1;
        return Reflect.get(target, key, receiver);
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === 'repositoryEntry') readEntry();
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });

    const plan = await launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
      loadModule: async () => ({ default: manifest }),
    });

    expect(reads).toEqual(
      Object.fromEntries(consumed.map((key) => [key, 1])),
    );
    expect(readEntry).toHaveBeenCalledTimes(1);
    expect(plan.catalog.code.artifactSchema).toBe(3);
    expect(plan.catalog.code).not.toHaveProperty('repositoryEntry');
    expect(plan.catalog.code.options).not.toHaveProperty('repositoryEntry');
    expect(executionConfigFromPlan(plan).catalog.code).not.toHaveProperty('repositoryEntry');

    const captured = launchConfig.snapshotRegistryEntry(manifest).repositoryEntry;
    expect(captured).not.toBe(repositoryEntry);
    expect(Object.isFrozen(captured)).toBe(true);
    repositoryEntry.firstPhase = 'existing-work';
    expect(captured).toEqual({ firstPhase: 'new-work' });
  });

  it('loads the exact packaged declarations by supplied path without storing them', async () => {
    const entries = [
      [codeEntry, { firstPhase: 'new-work' }],
      [decideEntry, { synthesizeCommit: 'new-work' }],
      [branchEntry, { createBranch: 'existing-work' }],
      [reviewEntry, { firstReview: 'existing-work' }],
      [prEntry, { openPullRequest: 'existing-work' }],
      [devEntry, undefined],
      [inspectEntry, undefined],
    ] as const;
    const locations = new Map(entries.map(([manifest]) => [
      manifest.id,
      new URL(`../../${manifest.id}/playbooks/${manifest.id}/${manifest.id}.playbook/${manifest.id}.registry.js`, import.meta.url),
    ]));
    const manifests = new Map(entries.map(([manifest]) => [
      locations.get(manifest.id)!.href,
      manifest,
    ]));
    const top = {
      captain: 'claude',
      players: { coder: 'codex', reviewer: 'claude', analyst: 'claude', inspector: 'claude' },
      playbooks: Object.fromEntries(entries.map(([manifest]) => [
        manifest.id,
        { roles: Object.fromEntries(manifest.requiredRoleIds.map((role) => [role, role])) },
      ])),
    };
    const modules = Object.fromEntries([...locations].map(([id, url], index) => [
      id,
      index % 2 === 0 ? fileURLToPath(url) : url.href,
    ]));
    const loadModule = vi.fn(async (from: string) => ({ default: manifests.get(from) }));
    const plan = await launchConfig.normalizeLaunchPlan(top, { modules, loadModule });

    for (const [manifest, expected] of entries) {
      const { id } = manifest;
      expect(Object.hasOwn(manifest, 'repositoryEntry')).toBe(expected !== undefined);
      expect(launchConfig.snapshotRegistryEntry(manifest).repositoryEntry).toEqual(expected);
      expect(plan.catalog[id].from).toBe(locations.get(id)!.href);
      expect(plan.catalog[id]).not.toHaveProperty('repositoryEntry');
    }
    expect(loadModule).toHaveBeenCalledTimes(entries.length);
    expect(await launchConfig.normalizeSelectedLaunchPlanDataOnly(top, {
      stored: structuralProjection(plan),
    })).toMatchObject({ catalog: plan.catalog });
  });

  it('rejects host capabilities from a stored structural projection', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
      loadModule: moduleLoader({
        'mod://code': entry('code', ['coder']),
      }),
    });
    const structural = structuralProjection(plan);
    structural.catalog.code.options = { hostCapabilities: {} };

    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(oneRoleConfig(), {
        configPath: '/tmp/playbook.config.yaml',
        stored: structural,
      }),
    ).rejects.toThrow(
      'stored structural catalog.code.options.hostCapabilities is host-owned and cannot be configured',
    );
  });

  it('shares exact referenced ids and excludes unused players from roster and readiness', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(
      {
        captain: 'claude',
        players: {
          'dev.shared': 'codex',
          'dev.reviewer': 'claude',
          'unused.offline': 'opencode',
        },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: 'dev.shared' },
          },
          review: {
            from: 'mod://review',
            roles: {
              coder: 'dev.shared',
              reviewer: 'dev.reviewer',
            },
          },
        },
      },
      {
        loadModule: moduleLoader({
          'mod://code': entry('code', ['coder']),
          'mod://review': entry('review', ['coder', 'reviewer']),
        }),
      },
    );

    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.shared',
      'dev.reviewer',
    ]);
    expect(plan.catalog.code.roles.coder.playerId).toBe('dev.shared');
    expect(plan.catalog.review.roles.coder.playerId).toBe('dev.shared');
    expect(plan.presentation.layout.initialVisible).toEqual(['dev.shared']);
    expect(launchConfig.adaptersFromLaunchPlan(plan)).toEqual([
      'claude',
      'codex',
    ]);
    expect(launchConfig.projectTmuxConfig(plan).players).toHaveLength(2);
  });

  it('lets one role explicitly reset shared concrete tuning to provider defaults', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(
      {
        captain: 'claude',
        players: {
          // This authored id collides with the first validation-only tuning
          // candidate; two overridden roles also require distinct checks.
          'binding-check-0': 'claude',
          'dev.shared': {
            adapter: 'codex',
            model: 'shared-model',
            effort: 'high',
          },
        },
        playbooks: {
          review: {
            from: 'mod://review',
            roles: {
              coder: { player: 'dev.shared', effort: 'xhigh' },
              reviewer: {
                player: 'dev.shared',
                model: false,
                effort: false,
              },
            },
          },
        },
      },
      {
        loadModule: moduleLoader({
          'mod://review': entry('review', ['coder', 'reviewer']),
        }),
      },
    );

    expect(plan.players[0].agent).toMatchObject({
      model: { kind: 'value', value: 'shared-model' },
      effort: { kind: 'value', value: 'high' },
    });
    expect(plan.catalog.review.roles.coder).toMatchObject({
      model: { kind: 'value', value: 'shared-model' },
      effort: { kind: 'value', value: 'xhigh' },
    });
    expect(plan.catalog.review.roles.reviewer).toMatchObject({
      model: { kind: 'provider-default' },
      effort: { kind: 'provider-default' },
    });
    expect(
      launchConfig.projectTmuxConfig(plan).players[0],
    ).toMatchObject({ model: 'shared-model', effort: 'high' });
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.shared',
    ]);
  });

  it.each([
    ['an empty authored roster', {}],
    ['an unreferenced authored player', { 'release.worker': 'codex' }],
  ])(
    'keeps a manifest with no delegated work exactly roleless with %s',
    async (_case, players) => {
      const plan = await launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players,
          playbooks: {
            checklist: { from: 'mod://checklist', roles: {} },
          },
        },
        {
          loadModule: moduleLoader({
            'mod://checklist': entry('checklist', []),
          }),
        },
      );

      expect(plan.catalog.checklist.requiredRoleIds).toEqual([]);
      expect(plan.catalog.checklist.roles).toEqual({});
      expect(plan.players).toEqual([]);
      expect(plan.presentation.layout.initialVisible).toEqual([]);
      expect(plan.presentation.layout.columnWeights).toEqual([1]);
      expect(launchConfig.adaptersFromLaunchPlan(plan)).toEqual(['claude']);
      const tmux = launchConfig.projectTmuxConfig(plan);
      expect(tmux.players).toEqual([]);
      expect(tmux.layout.initialVisible).toEqual([]);
      await expect(
        launchConfig.normalizeHostConfig(tmux),
      ).resolves.toMatchObject({
        players: [],
        layout: { initialVisible: [], columnWeights: [1] },
      });
    },
  );

  it('validates an authored player even when no role references it', async () => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players: {
            'unused.worker': { adapter: 'codex', effort: 'impossible' },
          },
          playbooks: {
            checklist: { from: 'mod://checklist', roles: {} },
          },
        },
        { prepareRegistryModule, loadModule },
      ),
    ).rejects.toThrow(/effort/);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'rejects unsupported role fastMode=%s before registry work',
    async (fastMode) => {
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(
          {
            captain: 'claude',
            players: { 'dev.coder': 'opencode' },
            playbooks: {
              code: {
                from: 'mod://code',
                roles: {
                  coder: { player: 'dev.coder', fastMode },
                },
              },
            },
          },
          { prepareRegistryModule, loadModule },
        ),
      ).rejects.toThrow(/fastMode.*not supported.*opencode/i);
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    'rejects unsupported selected role fastMode=%s before registry work',
    async (fastMode) => {
      const initial = await launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players: { 'dev.coder': 'opencode' },
          playbooks: {
            code: {
              from: 'mod://code',
              roles: { coder: 'dev.coder' },
            },
          },
        },
        {
          loadModule: moduleLoader({
            'mod://code': entry('code', ['coder']),
          }),
        },
      );
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeSelectedLaunchPlanDataOnly(
          {
            captain: 'claude',
            players: { 'dev.coder': 'opencode' },
            playbooks: {
              code: {
                from: 'mod://code',
                roles: {
                  coder: { player: 'dev.coder', fastMode },
                },
              },
            },
          },
          {
            configPath: '/tmp/playbook.config.yaml',
            stored: structuralProjection(initial),
            prepareRegistryModule,
            loadModule,
          },
        ),
      ).rejects.toThrow(/fastMode.*not supported.*opencode/i);
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it('rejects configured host capabilities before registry preparation', async () => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...oneRoleConfig(),
          playbooks: {
            code: {
              ...oneRoleConfig().playbooks.code,
              hostCapabilities: {},
            },
          },
        },
        { prepareRegistryModule, loadModule },
      ),
    ).rejects.toThrow(
      'playbooks.code.hostCapabilities is host-owned and cannot be configured',
    );
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('shows the first roleful playbook when a roleless one is enabled first', async () => {
    const plan = await launchConfig.normalizeLaunchPlan(
      {
        captain: 'claude',
        players: {
          'dev.coder': 'codex',
          'unused.reviewer': 'claude',
        },
        playbooks: {
          checklist: { from: 'mod://checklist', roles: {} },
          code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
        },
      },
      {
        loadModule: moduleLoader({
          'mod://checklist': entry('checklist', []),
          'mod://code': entry('code', ['coder']),
        }),
      },
    );

    expect(plan.presentation.layout.initialVisible).toEqual(['dev.coder']);
    expect(plan.presentation.layout.columnWeights).toEqual([1, 1]);
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.coder',
    ]);
    await expect(
      launchConfig.normalizeHostConfig(
        launchConfig.projectTmuxConfig(plan),
      ),
    ).resolves.toMatchObject({
      layout: { initialVisible: ['dev.coder'] },
    });
  });

  it.each([
    ['relative', './registry.js', 'config/registry.js'],
    ['parent-relative', '../registry.js', 'registry.js'],
    ['absolute', '/tmp/shared-registry.js', '/tmp/shared-registry.js'],
  ])('anchors a %s configured filesystem module to the primary config', (_case, from, expectedPath) => {
    const configPath = '/tmp/config/playbook.config.yaml';
    const expected = pathToFileURL(
      expectedPath.startsWith('/') ? expectedPath : join('/tmp', expectedPath),
    ).href;
    expect(launchConfig.canonicalizeRegistrySpecifier(from, configPath)).toBe(
      expected,
    );
  });

  it.each([
    ['file URL', 'file:///tmp/registry.js'],
    ['bare package', '@scope/playbook/registry'],
    ['custom specifier', 'mod://registry'],
  ])('preserves a %s configured module specifier', (_case, from) => {
    expect(
      launchConfig.canonicalizeRegistrySpecifier(
        from,
        '/tmp/config/playbook.config.yaml',
      ),
    ).toBe(from);
  });

  it('canonicalizes once, prepares every registry before importing any', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-launch-config-'));
    tempDirs.push(root);
    const configPath = join(root, 'config', 'playbook.config.yaml');
    const overlayPath = join(root, 'overlays', 'last.yaml');
    await mkdir(dirname(configPath), { recursive: true });
    await mkdir(dirname(overlayPath), { recursive: true });
    await writeFile(
      configPath,
      [
        'captain: claude',
        'players: { dev.coder: codex, dev.reviewer: claude }',
        'playbooks:',
        '  code: { from: ./base.js, roles: { coder: dev.coder } }',
        '  review: { from: ./review.js, roles: { reviewer: dev.reviewer } }',
        '',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      overlayPath,
      'playbooks: { code: { from: ../registries/code.js } }\n',
      'utf8',
    );

    const events: string[] = [];
    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      prepareRegistryModule: async ({ id, from }) => {
        events.push(`prepare:${id}:${from}`);
        return from.startsWith('file:')
          ? `${from.replace(/\.js$/, '.prepared.js')}`
          : `${from}?prepared`;
      },
      loadModule: async (specifier) => {
        events.push(`load:${specifier}`);
        const id = specifier.includes('code') ? 'code' : 'review';
        return {
          default: entry(id, id === 'code' ? ['coder'] : ['reviewer']),
        };
      },
    });

    expect(events.map((event) => event.split(':')[0])).toEqual([
      'prepare',
      'prepare',
      'load',
      'load',
    ]);
    const expectedCode = pathToFileURL(
      join(dirname(configPath), '..', 'registries', 'code.js'),
    ).href;
    expect(plan.catalog.code.from).toBe(
      expectedCode.replace(/\.js$/, '.prepared.js'),
    );
  });

  it.each([
    ['whitespace', ' mod://code', /canonical trimmed module specifier/],
    ['relative path', '../rewired.js', /canonical module specifier/],
    ['absolute path', '/tmp/rewired.js', /canonical module specifier/],
  ])('rejects a noncanonical prepared %s before import', async (_case, prepared, expected) => {
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        prepareRegistryModule: async () => prepared,
        loadModule,
      }),
    ).rejects.toThrow(expected);
    expect(loadModule).not.toHaveBeenCalled();
  });

  it.each([
    ['playbook id', { ...oneRoleConfig(), playbooks: { ' code': oneRoleConfig().playbooks.code } }],
    [
      'configured module',
      {
        ...oneRoleConfig(),
        playbooks: {
          code: { ...oneRoleConfig().playbooks.code, from: ' mod://code' },
        },
      },
    ],
    [
      'command override',
      {
        ...oneRoleConfig(),
        playbooks: {
          code: { ...oneRoleConfig().playbooks.code, command: ' code' },
        },
      },
    ],
  ])('rejects a noncanonical %s before preparation', async (_case, config) => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(config, {
        prepareRegistryModule,
        loadModule,
      }),
    ).rejects.toThrow(/canonical trimmed/);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it.each([
    ['manifest id', { id: ' code' }],
    ['manifest command', { command: ' code' }],
  ])('rejects a noncanonical %s immediately after import', async (_case, mutation) => {
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        loadModule: async () => ({
          default: { ...entry('code', ['coder']), ...mutation },
        }),
      }),
    ).rejects.toThrow(/canonical trimmed/);
  });

  it('normalizes legacy player effort only in the detached overlay plan', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-legacy-effort-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const overlayPath = join(root, 'legacy-effort.yaml');
    const source = [
      'captain: claude',
      'players:',
      '  dev.coder: { adapter: codex }',
      'playbooks:',
      '  code: { from: mod://code, roles: { coder: dev.coder } }',
      '',
    ].join('\n');
    const overlay = [
      'players:',
      '  dev.coder: { reasoningEffort: high }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    await writeFile(overlayPath, overlay, 'utf8');

    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      loadModule: moduleLoader({
        'mod://code': entry('code', ['coder']),
      }),
    });

    expect(plan.players[0].agent.effort).toEqual({
      kind: 'value',
      value: 'high',
    });
    expect(plan.players[0].agent).not.toHaveProperty('reasoningEffort');
    expect(launchConfig.projectTmuxConfig(plan).players[0]).toMatchObject({
      id: 'dev.coder',
      effort: 'high',
    });
    expect(await readFile(configPath, 'utf8')).toBe(source);
    expect(await readFile(overlayPath, 'utf8')).toBe(overlay);
  });

  it('rejects legacy per-playbook players before profile migration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-legacy-players-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const source = [
      'profiles:',
      '  worker: { adapter: codex }',
      'captain: claude',
      'playbooks:',
      '  code:',
      '    from: mod://code',
      '    players: { coder: worker }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    const loadModule = vi.fn();

    await expect(
      launchConfig.loadLaunchPlan({ userConfigPath: configPath, loadModule }),
    ).rejects.toThrow(/explicit-session-player major release.*top-level players.*roles/);
    expect(loadModule).not.toHaveBeenCalled();
    expect(await readFile(configPath, 'utf8')).toBe(source);
    await expect(access(`${configPath}.bak`)).rejects.toThrow();
  });

  it('migrates retired profiles only for Captain and top-level players', () => {
    const source = [
      'profiles:',
      '  judge: { adapter: claude, model: judge-model }',
      '  worker: { adapter: codex, model: worker-model }',
      'captain: judge',
      'players:',
      '  dev.coder: { profile: worker, model: role-default }',
      'playbooks:',
      '  code: { from: mod://code, roles: { coder: dev.coder } }',
      '',
    ].join('\n');
    const migratedText = launchConfig.migrateRetiredProfiles(source);
    const migrated = parseYaml(migratedText!);

    expect(migrated.profiles).toBeUndefined();
    expect(migrated.captain).toEqual({
      adapter: 'claude',
      model: 'judge-model',
    });
    expect(migrated.players['dev.coder']).toEqual({
      adapter: 'codex',
      model: 'role-default',
    });
    expect(migratedText).toContain('Migrated by playbook 3.0.0');
  });

  it('projects stored members before access, cloning, validation, or hooks', async () => {
    class UnselectedValue {
      invalid = undefined;
    }
    const poison = vi.fn(() => {
      throw new Error('unselected member was accessed');
    });
    const players: Record<string, unknown> = {
      'dev.coder': 'codex',
      'unused.class': new UnselectedValue(),
    };
    Object.defineProperty(players, 'Bad Player', {
      enumerable: true,
      get: poison,
    });
    const playbooks: Record<string, unknown> = {
      code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
      classed: new UnselectedValue(),
    };
    Object.defineProperty(playbooks, 'poison', {
      enumerable: true,
      get: poison,
    });
    const events: string[] = [];

    const plan = await launchConfig.normalizeLaunchPlan(
      { captain: 'claude', players, playbooks },
      {
        selectedMembers: {
          playbookIds: ['code'],
          playerIds: ['dev.coder'],
        },
        prepareRegistryModule: async ({ id, from }) => {
          events.push(`prepare:${id}`);
          return from;
        },
        loadModule: async () => {
          events.push('load:code');
          return { default: entry('code', ['coder']) };
        },
      },
    );

    expect(poison).not.toHaveBeenCalled();
    expect(events).toEqual(['prepare:code', 'load:code']);
    expect(Object.keys(plan.catalog)).toEqual(['code']);
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.coder',
    ]);
  });

  it.each(['config', 'playbooks', 'players'])(
    'rejects a selected %s class instance before hooks',
    async (path) => {
      class ConfigRecord {
        captain = 'claude';
        players: Record<string, unknown> = { 'dev.coder': 'codex' };
        playbooks: Record<string, unknown> = {
          code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
        };
      }
      const plain = oneRoleConfig();
      const top: Record<string, unknown> =
        path === 'config'
          ? (new ConfigRecord() as unknown as Record<string, unknown>)
          : {
              ...plain,
              [path]: Object.assign(
                Object.create(ConfigRecord.prototype),
                plain[path as 'playbooks' | 'players'],
              ),
            };
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();

      await expect(
        launchConfig.normalizeLaunchPlan(top, {
          selectedMembers: {
            playbookIds: ['code'],
            playerIds: ['dev.coder'],
          },
          prepareRegistryModule,
          loadModule,
        }),
      ).rejects.toThrow(/must contain only plain JSON objects/);
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it('reopens only stored members without rewriting or inspecting additions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-selected-reopen-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const source = [
      'captain: claude',
      'theme: mocha',
      'players:',
      '  dev.coder: codex',
      '  Bad Player: { adapter: unknown, extra: true }',
      'playbooks:',
      '  code: { from: mod://code, roles: { coder: dev.coder } }',
      '  added:',
      '    from: mod://added',
      '    players: { legacy: missing-profile }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    const notices: string[] = [];
    const prepareRegistryModule = vi.fn(async ({ from }) => from);
    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));

    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      selectedMembers: {
        playbookIds: ['code'],
        playerIds: ['dev.coder'],
      },
      prepareRegistryModule,
      loadModule,
      onNotice: (notice: string) => notices.push(notice),
    });

    expect(Object.keys(plan.catalog)).toEqual(['code']);
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.coder',
    ]);
    expect(plan.presentation.theme).toBe('mocha');
    expect(prepareRegistryModule).toHaveBeenCalledTimes(1);
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(notices).toEqual([]);
    expect(await readFile(configPath, 'utf8')).toBe(source);
    await expect(access(`${configPath}.bak`)).rejects.toThrow();
  });

  it('projects a selected launch from stored catalog data without preparation or import', async () => {
    const initial = await launchConfig.normalizeLaunchPlan(
      {
        captain: 'claude',
        players: {
          'dev.coder': 'codex',
          'dev.reviewer': 'claude',
        },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: {
              coder: 'dev.coder',
              reviewer: 'dev.reviewer',
            },
          },
        },
      },
      {
        loadModule: moduleLoader({
          'mod://code': entry('code', ['coder', 'reviewer']),
        }),
      },
    );
    const structural = structuralProjection(initial);
    const root = await mkdtemp(join(tmpdir(), 'playbook-selected-data-only-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    await writeFile(
      configPath,
      [
        'captain: { adapter: claude, model: current-captain }',
        'players:',
        '  dev.coder: { adapter: codex, model: current-player, effort: high }',
        '  dev.reviewer: { adapter: claude, model: current-reviewer }',
        'playbooks:',
        '  code:',
        '    from: mod://code',
        '    roles: { reviewer: dev.reviewer, coder: dev.coder }',
        '',
      ].join('\n'),
      'utf8',
    );
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();

    const plan = await launchConfig.loadSelectedLaunchPlanDataOnly({
      userConfigPath: configPath,
      structuralProjection: structural,
      prepareRegistryModule,
      loadModule,
    });

    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
    expect(plan.captain.model).toEqual({
      kind: 'value',
      value: 'current-captain',
    });
    expect(plan.players[0].agent).toMatchObject({
      model: { kind: 'value', value: 'current-player' },
      effort: { kind: 'value', value: 'high' },
    });
    expect(plan.catalog.code).toMatchObject({
      from: 'mod://code',
      manifestCommand: 'code',
      requiredRoleIds: ['coder', 'reviewer'],
      roles: {
        coder: {
          playerId: 'dev.coder',
          model: { kind: 'value', value: 'current-player' },
          effort: { kind: 'value', value: 'high' },
        },
        reviewer: {
          playerId: 'dev.reviewer',
          model: { kind: 'value', value: 'current-reviewer' },
          effort: { kind: 'provider-default' },
        },
      },
    });
  });

  it('merges selected overlay members without traversing poisoned additions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-selected-overlay-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const overlayPath = join(root, 'selected.yaml');
    await writeFile(
      configPath,
      [
        'captain: claude',
        'players:',
        '  dev.coder: codex',
        '  added.bad: { adapter: missing }',
        'playbooks:',
        '  code: { from: mod://code, roles: { coder: dev.coder } }',
        '  added: { from: mod://added, roles: { coder: added.bad } }',
        '',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      overlayPath,
      [
        'players:',
        '  dev.coder: { adapter: codex, model: current-model }',
        '  added.bad: { permissions: { mode: impossible } }',
        'playbooks:',
        '  code: { roles: { coder: dev.coder }, option: current }',
        '  added: { players: { retired: true } }',
        '',
      ].join('\n'),
      'utf8',
    );
    const events: string[] = [];
    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      selectedMembers: {
        playbookIds: ['code'],
        playerIds: ['dev.coder'],
      },
      prepareRegistryModule: async ({ id, from }) => {
        events.push(`prepare:${id}`);
        return from;
      },
      loadModule: async (specifier: string) => {
        events.push(`load:${specifier}`);
        return { default: entry('code', ['coder']) };
      },
    });

    expect(events).toEqual(['prepare:code', 'load:mod://code']);
    expect(plan.players).toMatchObject([
      {
        id: 'dev.coder',
        agent: { model: { kind: 'value', value: 'current-model' } },
      },
    ]);
    expect(plan.catalog.code.options).toEqual({ option: 'current' });
    expect(plan.catalog).not.toHaveProperty('added');
  });

  it('admits a selected member first supplied by a later overlay', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-selected-late-overlay-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const overlayPath = join(root, 'selected.yaml');
    await writeFile(
      configPath,
      ['captain: claude', 'players: {}', 'playbooks: {}', ''].join('\n'),
      'utf8',
    );
    await writeFile(
      overlayPath,
      [
        'players: { dev.coder: codex }',
        'playbooks:',
        '  code: { from: mod://code, roles: { coder: dev.coder } }',
        '',
      ].join('\n'),
      'utf8',
    );

    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      selectedMembers: {
        playbookIds: ['code'],
        playerIds: ['dev.coder'],
      },
      loadModule: moduleLoader({
        'mod://code': entry('code', ['coder']),
      }),
    });

    expect(Object.keys(plan.catalog)).toEqual(['code']);
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.coder',
    ]);
  });

  it('rejects a missing selected member before preparation or import', async () => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        selectedMembers: {
          playbookIds: ['code', 'review'],
          playerIds: ['dev.coder'],
        },
        prepareRegistryModule,
        loadModule,
      }),
    ).rejects.toThrow(/selected playbooks member "review" is missing/);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('rejects an unknown selected-members key before hooks', async () => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        selectedMembers: {
          playbookIds: ['code'],
          playerIds: ['dev.coder'],
          players: ['dev.coder'],
        },
        prepareRegistryModule,
        loadModule,
      }),
    ).rejects.toThrow(/selectedMembers has unknown key "players"/);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('rejects a selected accessor without invoking it', async () => {
    const getter = vi.fn(() => 'codex');
    const players: Record<string, unknown> = {};
    Object.defineProperty(players, 'dev.coder', {
      enumerable: true,
      get: getter,
    });
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players,
          playbooks: oneRoleConfig().playbooks,
        },
        {
          selectedMembers: {
            playbookIds: ['code'],
            playerIds: ['dev.coder'],
          },
          loadModule: vi.fn(),
        },
      ),
    ).rejects.toThrow(/players\.dev\.coder must be an enumerable data property/);
    expect(getter).not.toHaveBeenCalled();
  });

  it('rejects malformed retained config through installed cligent before hooks', async () => {
    const invalid: unknown[] = [
      { ...oneRoleConfig(), layoutt: {} },
      { ...oneRoleConfig(), layout: 'wide' },
      { ...oneRoleConfig(), captain: { adapter: 'missing' } },
      { ...oneRoleConfig(), captain: { adapter: 'claude', model: '' } },
      {
        ...oneRoleConfig(),
        players: { 'dev.coder': { adapter: 'codex', extra: true } },
      },
      {
        ...oneRoleConfig(),
        players: { 'dev.coder': { adapter: 'codex', model: '' } },
      },
      {
        ...oneRoleConfig(),
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: { player: 'dev.coder', adapter: 'claude' } },
          },
        },
      },
      {
        ...oneRoleConfig(),
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: { player: 'dev.coder', model: true } },
          },
        },
      },
      {
        ...oneRoleConfig(),
        players: { captain: 'codex' },
        playbooks: {
          code: { from: 'mod://code', roles: { coder: 'captain' } },
        },
      },
      {
        ...oneRoleConfig(),
        players: { 'dev.coder': { adapter: 'codex', effort: 'extreme' } },
      },
    ];
    for (const config of invalid) {
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(config, {
          prepareRegistryModule,
          loadModule,
        }),
      ).rejects.toThrow();
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['artifact schema 1', { artifactSchema: 1 }],
    [
      'artifact schema 2',
      {
        artifactSchema: 2,
        runtimeProfile: { kind: 'bespoke', artifactSchema: 2 },
      },
    ],
    ['artifact schema 4', { artifactSchema: 4 }],
    ['missing runtime profile', { runtimeProfile: undefined }],
    [
      'shared-factory schema skew',
      {
        runtimeProfile: {
          kind: 'shared-factory',
          compat: { artifactSchema: 2, runtimeAbi: 1 },
        },
      },
    ],
    [
      'bespoke schema skew',
      { runtimeProfile: { kind: 'bespoke', artifactSchema: 2 } },
    ],
    [
      'malformed shared-factory compat',
      {
        runtimeProfile: {
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 1, extra: true },
        },
      },
    ],
    [
      'noninteger shared-factory ABI',
      {
        runtimeProfile: {
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 1.5 },
        },
      },
    ],
    ['missing concurrent sets', { concurrentRoleSets: undefined }],
    ['one-role concurrent set', { concurrentRoleSets: [['coder']] }],
    ['unknown concurrent role', { concurrentRoleSets: [['coder', 'other']] }],
    ['duplicate concurrent role', { concurrentRoleSets: [['coder', 'coder']] }],
    ['noncanonical role', { requiredRoleIds: ['Coder'] }],
    ['canonical collision', { requiredRoleIds: ['coder', 'Coder'] }],
  ])('rejects a registry with %s', async (_case, mutation) => {
    const malformed = { ...entry('code', ['coder']), ...mutation };
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        loadModule: async () => ({ default: malformed }),
      }),
    ).rejects.toThrow(/no valid registry entry/);
  });

  it.each([
    ['an explicit undefined', undefined],
    ['null', null],
    ['a scalar', 'new-work'],
    ['an array', ['new-work']],
    ['a non-plain object', new Map([['firstPhase', 'new-work']])],
    ['a custom prototype', Object.create({ firstPhase: 'new-work' })],
    ['a blank key', { '': 'new-work' }],
    ['an untrimmed key', { ' firstPhase': 'new-work' }],
    ['a symbol key', { [Symbol('firstPhase')]: 'new-work' }],
    ['a non-enumerable key', Object.defineProperty({}, 'firstPhase', { value: 'new-work' })],
    ['an unsupported mode', { firstPhase: 'create' }],
  ])('rejects a repository entry map with %s before factory work', async (_case, repositoryEntry) => {
    const validateOptions = vi.fn();
    const createRuntime = vi.fn();
    const manifest = { ...entry('code', ['coder']), repositoryEntry, validateOptions, createRuntime };
    await expect(launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
      loadModule: async () => ({ default: manifest }),
    })).rejects.toThrow(/mod:\/\/code.*no valid registry entry.*repositoryEntry/);
    expect(validateOptions).not.toHaveBeenCalled();
    expect(createRuntime).not.toHaveBeenCalled();
  });

  it('never evaluates a repository entry accessor while loading a supplied module', async () => {
    const get = vi.fn(() => 'new-work');
    const mapWithAccessor = Object.defineProperty({}, 'firstPhase', { get, enumerable: true });
    const declarationWithAccessor = Object.defineProperty(entry('code', ['coder']), 'repositoryEntry', {
      get: () => ({ firstPhase: get() }),
      enumerable: true,
    });
    for (const manifest of [declarationWithAccessor, { ...entry('code', ['coder']), repositoryEntry: mapWithAccessor }]) {
      await expect(launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        modules: { code: 'file:///registry/code.js' },
        loadModule: async () => ({ default: manifest }),
      })).rejects.toThrow(/file:\/\/\/registry\/code\.js.*repositoryEntry.*data property/);
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('ignores inherited declarations and accepts empty and null-prototype maps', async () => {
    const get = vi.fn(() => null);
    const inherited = Object.assign(Object.create(
      Object.defineProperty({}, 'repositoryEntry', { get }),
    ), entry('code', ['coder']));
    const map = Object.assign(Object.create(null), { ['__proto__']: 'new-work' });
    for (const [manifest, expected] of [
      [inherited, undefined],
      [{ ...entry('code', ['coder']), repositoryEntry: {} }, {}],
      [{ ...entry('code', ['coder']), repositoryEntry: map }, { ['__proto__']: 'new-work' }],
    ]) {
      const plan = await launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        loadModule: async () => ({ default: manifest }),
      });
      expect(launchConfig.snapshotRegistryEntry(manifest).repositoryEntry).toEqual(expected);
      expect(plan.catalog.code).not.toHaveProperty('repositoryEntry');
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('binds non-ASCII canonical local role ids and refuses noncanonical ones', async () => {
    const loadModule = moduleLoader({
      'mod://zh': entry('zh', ['编码者', '审查者'], 'zh'),
    });
    const zhConfig = () => ({
      captain: 'claude',
      players: { 'dev.coder': 'codex', 'dev.reviewer': 'claude' },
      playbooks: {
        zh: {
          from: 'mod://zh',
          roles: { 编码者: 'dev.coder', 审查者: 'dev.reviewer' },
        },
      },
    });

    const plan = await launchConfig.normalizeLaunchPlan(zhConfig(), {
      loadModule,
    });
    expect(plan.catalog.zh.requiredRoleIds).toEqual(['编码者', '审查者']);
    expect(Object.keys(plan.catalog.zh.roles)).toEqual(['编码者', '审查者']);
    expect(plan.catalog.zh.roles.编码者.playerId).toBe('dev.coder');
    expect(plan.catalog.zh.roles.审查者.playerId).toBe('dev.reviewer');
    expect(plan.players.map((player: any) => player.id)).toEqual([
      'dev.coder',
      'dev.reviewer',
    ]);

    const refused: Array<[string, RegExp]> = [
      ['Coder', /must be a canonical lowercase local role id/],
      ['code r', /must be a canonical lowercase local role id/],
      ['captain', /binds local role "captain", which is reserved/],
    ];
    for (const [roleKey, message] of refused) {
      const config: any = oneRoleConfig();
      config.playbooks.code.roles = { [roleKey]: 'dev.coder' };
      const rejectingLoad = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(config, {
          loadModule: rejectingLoad,
        }),
      ).rejects.toThrow(message);
      expect(rejectingLoad).not.toHaveBeenCalled();
    }
    await expect(
      launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
        loadModule: moduleLoader({ 'mod://code': entry('code', ['编码 者']) }),
      }),
    ).rejects.toThrow(/no valid registry entry/);
  });

  it('requires exact role coverage and distinct concurrent players', async () => {
    const loadDecide = moduleLoader({
      'mod://decide': entry(
        'decide',
        ['coder', 'reviewer'],
        'decide',
        [['coder', 'reviewer']],
      ),
    });
    const base = {
      captain: 'claude',
      players: { 'dev.shared': 'codex', 'dev.other': 'claude' },
    };
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...base,
          playbooks: {
            decide: {
              from: 'mod://decide',
              roles: { coder: 'dev.shared' },
            },
          },
        },
        { loadModule: loadDecide },
      ),
    ).rejects.toThrow(/must exactly cover requiredRoleIds.*missing "reviewer"/);
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...base,
          playbooks: {
            decide: {
              from: 'mod://decide',
              roles: {
                coder: 'dev.shared',
                reviewer: 'dev.other',
                observer: 'dev.other',
              },
            },
          },
        },
        { loadModule: loadDecide },
      ),
    ).rejects.toThrow(/must exactly cover requiredRoleIds.*extra "observer"/);
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...base,
          playbooks: {
            decide: {
              from: 'mod://decide',
              roles: {
                coder: 'dev.shared',
                reviewer: 'dev.shared',
              },
            },
          },
        },
        { loadModule: loadDecide },
      ),
    ).rejects.toThrow(/pairwise-distinct player ids/);
  });

  it('carries option slices without duplicating shell-owned validation', async () => {
    const validateOptions = vi.fn(() => {
      throw new Error('shell-owned validator ran in launcher');
    });
    const manifest = {
      ...entry('code', ['coder']),
      validateOptions,
    };
    const plan = await launchConfig.normalizeLaunchPlan(
      {
        ...oneRoleConfig(),
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: 'dev.coder' },
            workflowOption: { exact: true },
          },
        },
      },
      { loadModule: async () => ({ default: manifest }) },
    );
    expect(validateOptions).not.toHaveBeenCalled();
    expect(plan.catalog.code.options).toEqual({
      workflowOption: { exact: true },
    });
  });

  it('rejects unknown players and non-JSON retained values before hooks', async () => {
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...oneRoleConfig(),
          playbooks: {
            code: { from: 'mod://code', roles: { coder: 'dev.missing' } },
          },
        },
        { loadModule },
      ),
    ).rejects.toThrow(/unknown player "dev\.missing"/);

    const getterConfig = oneRoleConfig();
    getterConfig.players['dev.coder'] = { adapter: 'codex' } as never;
    Object.defineProperty(getterConfig.players['dev.coder'], 'model', {
      enumerable: true,
      get: () => 'surprise',
    });
    await expect(
      launchConfig.normalizeLaunchPlan(getterConfig, { loadModule }),
    ).rejects.toThrow(/enumerable data property/);

    const sparse = new Array(2);
    sparse[1] = 'value';
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          ...oneRoleConfig(),
          playbooks: {
            code: {
              from: 'mod://code',
              roles: { coder: 'dev.coder' },
              sparse,
            },
          },
        },
        { loadModule },
      ),
    ).rejects.toThrow(/sparse array slots/);
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('keeps the config module leaf-only and re-exports compatibility helpers', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./bin/launch-config.js', import.meta.url)),
      'utf8',
    );
    expect(source).not.toContain("from './playbook.js'");
    expect(source).not.toContain("from './run.js'");
    for (const name of [
      'PLAYBOOK_CAPTAIN_MODULE',
      'canonicalizeRegistrySpecifier',
      'composeGenericConfig',
      'loadLaunchPlan',
      'normalizeLaunchPlan',
      'projectTmuxConfig',
      'resolveUserConfigPath',
    ]) {
      expect(launcher[name as keyof typeof launcher]).toBe(
        launchConfig[name as keyof typeof launchConfig],
      );
    }
    expect(launchConfig.projectHostAgent).toBeTypeOf('function');
  });

  it('ships the explicit shared-player starter topology', async () => {
    const template = parseYaml(
      readFileSync(
        fileURLToPath(
          new URL('./playbook.config.template.yaml', import.meta.url),
        ),
        'utf8',
      ),
    );
    expect(Object.keys(template.players)).toEqual([
      'dev.coder',
      'dev.reviewer',
      'dev.analyst',
      'inspect.inspector',
    ]);
    expect(template.playbooks.code.roles).toEqual({ coder: 'dev.coder' });
    expect(template.playbooks.review.roles).toEqual({
      coder: 'dev.coder',
      reviewer: 'dev.reviewer',
    });
    expect(template.playbooks.decide.roles).toEqual(
      template.playbooks.review.roles,
    );
    // DR-044: the DEV planner binds a distinct seeded player, so planning
    // context cannot bleed into the shared review conversation.
    expect(template.playbooks.dev.roles).toEqual({ analyst: 'dev.analyst' });
    expect(template.players['dev.analyst']).toEqual({
      adapter: 'claude',
      effort: 'medium',
      permissions: { mode: 'auto' },
    });
    // DR-050: BRANCH and PR bind Coder to the same dev.coder player as CODE
    // and REVIEW, so one Coder names the branch, commits, and describes the
    // pull request; no player is added.
    expect(template.playbooks.branch.roles).toEqual({ coder: 'dev.coder' });
    expect(template.playbooks.pr.roles).toEqual({ coder: 'dev.coder' });
    expect(template.playbooks.inspect.roles).toEqual({ inspector: 'inspect.inspector' });
    expect(template.players['inspect.inspector']).toEqual({ adapter: 'claude', effort: 'medium', permissions: { mode: 'auto' } });
    expect(Object.keys(template.playbooks)).toEqual([
      'code',
      'review',
      'decide',
      'dev',
      'branch',
      'pr',
      'inspect',
    ]);
    for (const block of Object.values(template.playbooks)) {
      expect(block).not.toHaveProperty('players');
    }
    const plan = await launchConfig.normalizeLaunchPlan(template, {
      loadModule: moduleLoader({
        '@sublang/playbook/code/registry': entry('code', ['coder']),
        '@sublang/playbook/review/registry': entry('review', [
          'coder',
          'reviewer',
        ]),
        '@sublang/playbook/decide/registry': entry(
          'decide',
          ['coder', 'reviewer'],
          'decide',
          [['coder', 'reviewer']],
        ),
        '@sublang/playbook/dev/registry': entry('dev', ['analyst']),
        '@sublang/playbook/branch/registry': entry('branch', ['coder']),
        '@sublang/playbook/pr/registry': entry('pr', ['coder']),
        '@sublang/playbook/inspect/registry': entry('inspect', ['inspector']),
      }),
    });
    expect(plan.players.map((player: { id: string }) => player.id)).toEqual([
      'dev.coder',
      'dev.reviewer',
      'dev.analyst',
      'inspect.inspector',
    ]);
  });
});

describe('adapter-scoped fast mode', () => {
  it('composes player and role fast mode, and erases it from structure', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(
      {
        captain: { adapter: 'claude', fastMode: true },
        players: {
          'dev.coder': { adapter: 'codex', fastMode: true },
          'dev.reviewer': { adapter: 'claude' },
        },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: {
              // `false` is a literal request, not an inherited omission.
              coder: { player: 'dev.coder', fastMode: false },
              reviewer: 'dev.reviewer',
            },
          },
        },
      },
      {
        loadModule: moduleLoader({
          'mod://code': entry('code', ['coder', 'reviewer']),
        }),
      },
    );

    expect(plan.captain.fastMode).toBe(true);
    const coder = plan.players.find((p: any) => p.id === 'dev.coder');
    expect(coder.agent.fastMode).toBe(true);
    const reviewer = plan.players.find((p: any) => p.id === 'dev.reviewer');
    expect(reviewer.agent).not.toHaveProperty('fastMode');

    // The role override beats the player default; an omitted role inherits.
    expect(plan.catalog.code.roles.coder.fastMode).toBe(false);
    expect(plan.catalog.code.roles.reviewer).not.toHaveProperty('fastMode');

    // It reaches cligent through the host projection...
    const tmux: any = launchConfig.projectTmuxConfig(plan);
    expect(tmux.captain.fastMode).toBe(true);

    // ...but never participates in structural identity, so toggling it
    // cannot force a fresh Captain session.
    expect(JSON.stringify(structuralProjection(plan))).not.toContain(
      'fastMode',
    );
  });

  it('inherits the player default when a role omits fast mode', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(
      {
        captain: 'claude',
        players: { 'dev.coder': { adapter: 'codex', fastMode: true } },
        playbooks: {
          code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
        },
      },
      {
        loadModule: moduleLoader({ 'mod://code': entry('code', ['coder']) }),
      },
    );
    expect(plan.catalog.code.roles.coder.fastMode).toBe(true);
  });

  it('refuses a non-boolean fast mode on a player or a role', async () => {
    const load = {
      loadModule: moduleLoader({ 'mod://code': entry('code', ['coder']) }),
    };
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players: { 'dev.coder': { adapter: 'codex', fastMode: 'yes' } },
          playbooks: {
            code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
          },
        },
        load,
      ),
    ).rejects.toThrow(/fastMode/);

    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players: { 'dev.coder': 'codex' },
          playbooks: {
            code: {
              from: 'mod://code',
              roles: { coder: { player: 'dev.coder', fastMode: 'yes' } },
            },
          },
        },
        load,
      ),
    ).rejects.toThrow(/fastMode must be a boolean/);
  });
});

describe('adapter-scoped subagent model', () => {
  const load = {
    loadModule: moduleLoader({
      'mod://code': entry('code', ['coder', 'reviewer', 'tester']),
    }),
  };

  function subagentConfig(roles: Record<string, unknown>) {
    return {
      captain: { adapter: 'claude', subagentModel: 'captain-subagents' },
      players: {
        'dev.coder': { adapter: 'claude', subagentModel: 'player-subagents' },
      },
      playbooks: { code: { from: 'mod://code', roles } },
    };
  }

  it('composes player and role subagent models, and erases them from structure', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(
      subagentConfig({
        coder: { player: 'dev.coder', subagentModel: 'role-subagents' },
        // `false` selects the provider default over the pinned player value.
        reviewer: { player: 'dev.coder', subagentModel: false },
        tester: 'dev.coder',
      }),
      load,
    );

    expect(plan.captain.subagentModel).toBe('captain-subagents');
    expect(plan.players[0].agent.subagentModel).toBe('player-subagents');
    expect(plan.catalog.code.roles.coder.subagentModel).toBe('role-subagents');
    expect(plan.catalog.code.roles.reviewer).not.toHaveProperty('subagentModel');
    expect(plan.catalog.code.roles.tester.subagentModel).toBe(
      'player-subagents',
    );

    const tmux: any = launchConfig.projectTmuxConfig(plan);
    expect(tmux.captain.subagentModel).toBe('captain-subagents');
    expect(tmux.players[0].subagentModel).toBe('player-subagents');
    expect(tmux.captain.options.sessionAgents.captain.subagentModel).toBe(
      'captain-subagents',
    );
    expect(launchConfig.projectHostAgent(plan.players[0].agent)).toEqual({
      adapter: 'claude',
      subagentModel: 'player-subagents',
    });
    await expect(launchConfig.normalizeHostConfig(tmux)).resolves.toMatchObject(
      { captain: { subagentModel: 'captain-subagents' } },
    );

    // The headless front end's execution projection carries the same values.
    const execution: any = executionConfigFromPlan(plan);
    expect(execution.captain.subagentModel).toBe('captain-subagents');
    expect(execution.players[0].subagentModel).toBe('player-subagents');
    expect(execution.catalog.code.roles.coder.subagentModel).toBe(
      'role-subagents',
    );
    expect(execution.catalog.code.roles.reviewer).not.toHaveProperty('subagentModel');
    expect(execution.catalog.code.roles.tester.subagentModel).toBe(
      'player-subagents',
    );

    expect(JSON.stringify(structuralProjection(plan))).not.toContain(
      'subagentModel',
    );
  });

  it('reopens against the stored structure when only the subagent model changed', async () => {
    const initial = await launchConfig.normalizeLaunchPlan(
      subagentConfig({
        coder: 'dev.coder',
        reviewer: 'dev.coder',
        tester: 'dev.coder',
      }),
      load,
    );
    const reopened: any = await launchConfig.normalizeSelectedLaunchPlanDataOnly(
      {
        captain: { adapter: 'claude', subagentModel: false },
        players: {
          'dev.coder': { adapter: 'claude', subagentModel: 'retuned' },
        },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: {
              coder: { player: 'dev.coder', subagentModel: false },
              reviewer: { player: 'dev.coder', subagentModel: 'role-pin' },
              tester: 'dev.coder',
            },
          },
        },
      },
      {
        configPath: '/tmp/playbook.config.yaml',
        stored: structuralProjection(initial),
      },
    );

    expect(reopened.captain).not.toHaveProperty('subagentModel');
    expect(reopened.players[0].agent.subagentModel).toBe('retuned');
    expect(reopened.catalog.code.roles.coder).not.toHaveProperty(
      'subagentModel',
    );
    expect(reopened.catalog.code.roles.reviewer.subagentModel).toBe(
      'role-pin',
    );
    expect(reopened.catalog.code.roles.tester.subagentModel).toBe('retuned');
    expect(structuralProjection(reopened)).toEqual(
      structuralProjection(initial),
    );
  });

  it('retunes a role subagent model through a --with overlay', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-subagent-overlay-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const overlayPath = join(root, 'cheap-subagents.yaml');
    const source = [
      'captain: claude',
      'players:',
      '  dev.coder: { adapter: claude, subagentModel: player-subagents }',
      'playbooks:',
      '  code:',
      '    from: mod://code',
      '    roles: { coder: dev.coder, reviewer: dev.coder, tester: dev.coder }',
      '',
    ].join('\n');
    const overlay = [
      'playbooks:',
      '  code:',
      '    roles:',
      '      coder: { player: dev.coder, subagentModel: overlay-subagents }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    await writeFile(overlayPath, overlay, 'utf8');

    const plan: any = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      ...load,
    });

    expect(plan.catalog.code.roles.coder.subagentModel).toBe(
      'overlay-subagents',
    );
    expect(plan.catalog.code.roles.reviewer.subagentModel).toBe(
      'player-subagents',
    );
    expect(await readFile(configPath, 'utf8')).toBe(source);
    expect(await readFile(overlayPath, 'utf8')).toBe(overlay);
  });

  it.each([
    ['blank', '  '],
    ['non-string', 7],
    ['true', true],
  ])('refuses a %s role subagent model before registry work', async (_case, value) => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        subagentConfig({
          coder: { player: 'dev.coder', subagentModel: value },
          reviewer: 'dev.coder',
          tester: 'dev.coder',
        }),
        { prepareRegistryModule, loadModule },
      ),
    ).rejects.toThrow(
      'playbooks.code.roles.coder.subagentModel must be a nonblank string or false for provider-default',
    );
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it.each([
    ['blank player', 'player', '  '],
    ['non-string player', 'player', 7],
    ['blank Captain', 'captain', ''],
    ['non-string Captain', 'captain', 7],
  ] as const)(
    'refuses a %s subagent model before registry work',
    async (_case, where, value) => {
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(
          {
            captain:
              where === 'captain'
                ? { adapter: 'claude', subagentModel: value }
                : 'claude',
            players: {
              'dev.coder':
                where === 'player'
                  ? { adapter: 'claude', subagentModel: value }
                  : 'claude',
            },
            playbooks: {
              code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
            },
          },
          { prepareRegistryModule, loadModule },
        ),
      ).rejects.toThrow(
        where === 'captain'
          ? /captain\.subagentModel .*must be a non-blank string/
          : /players\[0\]\.subagentModel .*must be a non-blank string/,
      );
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'a role binding',
      {
        captain: 'claude',
        players: { 'dev.coder': 'opencode' },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: { player: 'dev.coder', subagentModel: 'sub' } },
          },
        },
      },
    ],
    [
      'a player block',
      {
        captain: 'claude',
        players: { 'dev.coder': { adapter: 'opencode', subagentModel: 'sub' } },
        playbooks: {
          code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
        },
      },
    ],
  ])(
    'rejects a subagent model on an OpenCode player in %s before registry work',
    async (_case, config) => {
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(config, {
          prepareRegistryModule,
          loadModule,
        }),
      ).rejects.toThrow(/subagentModel is not supported for adapter "opencode"/);
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it('rejects an OpenCode binding subagent model on a selected reopen', async () => {
    const config = {
      captain: 'claude',
      players: { 'dev.coder': 'opencode' },
      playbooks: {
        code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
      },
    };
    const initial = await launchConfig.normalizeLaunchPlan(config, {
      loadModule: moduleLoader({ 'mod://code': entry('code', ['coder']) }),
    });
    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(
        {
          ...config,
          playbooks: {
            code: {
              from: 'mod://code',
              roles: { coder: { player: 'dev.coder', subagentModel: 'sub' } },
            },
          },
        },
        {
          configPath: '/tmp/playbook.config.yaml',
          stored: structuralProjection(initial),
        },
      ),
    ).rejects.toThrow(/subagentModel is not supported for adapter "opencode"/);
  });
});

describe('subagent effort and the delegation default (DR-076)', () => {
  const load = {
    loadModule: moduleLoader({
      'mod://code': entry('code', ['coder', 'reviewer', 'tester']),
    }),
  };

  function effortConfig(roles: Record<string, unknown>) {
    return {
      captain: { adapter: 'claude', subagentEffort: 'low' },
      players: {
        'dev.coder': { adapter: 'claude', subagentEffort: 'medium' },
      },
      playbooks: { code: { from: 'mod://code', roles } },
    };
  }

  it('resolves delegation defaults from the installed adapter capability and honors false', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-delegation-default-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const source = [
      'captain: claude',
      'players:',
      '  dev.coder: claude',
      '  dev.reviewer: codex',
      '  dev.tester: { adapter: claude, subagentModel: false }',
      'playbooks:',
      '  code:',
      '    from: mod://code',
      '    roles: { coder: dev.coder, reviewer: dev.reviewer, tester: dev.tester }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');

    const plan: any = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      ...load,
    });

    expect(plan.captain.subagentModel).toBe('inherit');
    const agents = Object.fromEntries(
      plan.players.map((player: any) => [player.id, player.agent]),
    );
    expect(agents['dev.coder'].subagentModel).toBe('inherit');
    expect(agents['dev.reviewer'].subagentModel).toBeUndefined();
    expect(agents['dev.tester']).not.toHaveProperty('subagentModel');
    expect(plan.catalog.code.roles.coder.subagentModel).toBe('inherit');
    expect(plan.catalog.code.roles.reviewer.subagentModel).toBeUndefined();
    expect(plan.catalog.code.roles.tester).not.toHaveProperty('subagentModel');

    // Both front ends receive the resolved default.
    const tmux: any = launchConfig.projectTmuxConfig(plan);
    expect(tmux.captain.subagentModel).toBe('inherit');
    expect(
      tmux.players.find((player: any) => player.id === 'dev.coder')
        .subagentModel,
    ).toBe('inherit');
    expect(
      tmux.players.find((player: any) => player.id === 'dev.tester'),
    ).not.toHaveProperty('subagentModel');
    await expect(launchConfig.normalizeHostConfig(tmux)).resolves.toMatchObject(
      { captain: { subagentModel: 'inherit' } },
    );
    const execution: any = executionConfigFromPlan(plan);
    expect(execution.captain.subagentModel).toBe('inherit');
    expect(execution.catalog.code.roles.coder.subagentModel).toBe('inherit');
    expect(execution.catalog.code.roles.reviewer.subagentModel).toBeUndefined();

    // The config file is never rewritten, and structure carries no default.
    expect(await readFile(configPath, 'utf8')).toBe(source);
    expect(JSON.stringify(structuralProjection(plan))).not.toContain(
      'subagent',
    );
  });

  it.each(['claude', 'codex'])('carries %s subagent tuning through both front ends and role overrides', async (adapter) => {
    const plan: any = await launchConfig.normalizeLaunchPlan({
      captain: { adapter, subagentModel: 'inherit', subagentEffort: 'low' },
      players: {
        'dev.coder': { adapter, subagentModel: 'inherit', subagentEffort: 'medium' },
      },
      playbooks: { code: { from: 'mod://code', roles: {
        coder: { player: 'dev.coder', subagentEffort: 'high' },
        reviewer: 'dev.coder',
        tester: { player: 'dev.coder', subagentModel: false, subagentEffort: false },
      } } },
    }, load);
    for (const projection of [launchConfig.projectTmuxConfig(plan), executionConfigFromPlan(plan)] as any[]) {
      expect(projection.captain).toMatchObject({ subagentModel: 'inherit', subagentEffort: 'low' });
    }
    const roles = plan.catalog.code.roles;
    expect(roles.coder).toMatchObject({ subagentModel: 'inherit', subagentEffort: 'high' });
    expect(roles.reviewer).toMatchObject({ subagentModel: 'inherit', subagentEffort: 'medium' });
    expect(roles.tester).not.toHaveProperty('subagentModel');
    expect(roles.tester).not.toHaveProperty('subagentEffort');
    expect(JSON.stringify(structuralProjection(plan))).not.toContain('subagent');
  });

  it('keeps plain Codex untuned while explicit block and role efforts inherit the parent', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan({
      captain: { adapter: 'codex', subagentEffort: 'low' },
      players: { 'dev.coder': 'codex' },
      playbooks: { code: { from: 'mod://code', roles: {
        coder: { player: 'dev.coder', subagentEffort: 'high' }, reviewer: 'dev.coder', tester: 'dev.coder',
      } } },
    }, load);
    expect(plan.captain).toMatchObject({ subagentModel: 'inherit', subagentEffort: 'low' });
    expect(plan.players[0].agent).not.toHaveProperty('subagentModel');
    expect(plan.catalog.code.roles.coder).toMatchObject({ subagentModel: 'inherit', subagentEffort: 'high' });
    expect(plan.catalog.code.roles.reviewer).not.toHaveProperty('subagentModel');
  });

  it.each(['captain', 'player'])('rejects a false subagent effort on the %s block before imports', async (target) => {
    const agent = { adapter: 'codex', subagentEffort: false };
    const config = {
      captain: target === 'captain' ? agent : 'codex',
      players: { 'dev.coder': target === 'player' ? agent : 'codex' },
      playbooks: { code: { from: 'mod://code', roles: { coder: 'dev.coder' } } },
    };
    const loadModule = vi.fn();
    await expect(launchConfig.normalizeLaunchPlan(config, { loadModule })).rejects.toThrow(/subagentEffort.*false.*role bindings/);
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('accepts an explicit inherit on a block and a binding', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(
      {
        captain: { adapter: 'claude', subagentModel: 'inherit' },
        players: {
          'dev.coder': { adapter: 'claude', subagentModel: 'claude-haiku-4-5' },
        },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: {
              coder: { player: 'dev.coder', subagentModel: 'inherit' },
              reviewer: 'dev.coder',
              tester: 'dev.coder',
            },
          },
        },
      },
      load,
    );
    expect(plan.captain.subagentModel).toBe('inherit');
    expect(plan.catalog.code.roles.coder.subagentModel).toBe('inherit');
    expect(plan.catalog.code.roles.reviewer.subagentModel).toBe(
      'claude-haiku-4-5',
    );
  });

  it('composes block and binding subagent efforts, and erases them from structure', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(
      effortConfig({
        coder: { player: 'dev.coder', subagentEffort: 'high' },
        // `false` selects the provider default — the agent chooses — over
        // the pinned player value.
        reviewer: { player: 'dev.coder', subagentEffort: false },
        tester: 'dev.coder',
      }),
      load,
    );

    expect(plan.captain.subagentEffort).toBe('low');
    expect(plan.players[0].agent).toMatchObject({
      subagentModel: 'inherit',
      subagentEffort: 'medium',
    });
    expect(plan.catalog.code.roles.coder).toMatchObject({
      subagentModel: 'inherit',
      subagentEffort: 'high',
    });
    expect(plan.catalog.code.roles.reviewer.subagentModel).toBe('inherit');
    expect(plan.catalog.code.roles.reviewer).not.toHaveProperty(
      'subagentEffort',
    );
    expect(plan.catalog.code.roles.tester.subagentEffort).toBe('medium');

    const tmux: any = launchConfig.projectTmuxConfig(plan);
    expect(tmux.captain.subagentEffort).toBe('low');
    expect(tmux.players[0].subagentEffort).toBe('medium');
    expect(tmux.captain.options.sessionAgents.captain.subagentEffort).toBe(
      'low',
    );
    expect(launchConfig.projectHostAgent(plan.players[0].agent)).toEqual({
      adapter: 'claude',
      subagentModel: 'inherit',
      subagentEffort: 'medium',
    });
    await expect(launchConfig.normalizeHostConfig(tmux)).resolves.toMatchObject(
      { captain: { subagentEffort: 'low' } },
    );

    const execution: any = executionConfigFromPlan(plan);
    expect(execution.captain.subagentEffort).toBe('low');
    expect(execution.players[0].subagentEffort).toBe('medium');
    expect(execution.catalog.code.roles.coder.subagentEffort).toBe('high');
    expect(execution.catalog.code.roles.reviewer).not.toHaveProperty(
      'subagentEffort',
    );

    expect(JSON.stringify(structuralProjection(plan))).not.toContain(
      'subagentEffort',
    );
  });

  it('reopens against the stored structure when only the subagent effort changed', async () => {
    const initial = await launchConfig.normalizeLaunchPlan(
      effortConfig({
        coder: 'dev.coder',
        reviewer: 'dev.coder',
        tester: 'dev.coder',
      }),
      load,
    );
    const reopened: any = await launchConfig.normalizeSelectedLaunchPlanDataOnly(
      {
        captain: 'claude',
        players: { 'dev.coder': { adapter: 'claude', subagentEffort: 'max' } },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: {
              coder: { player: 'dev.coder', subagentEffort: false },
              reviewer: { player: 'dev.coder', subagentEffort: 'minimal' },
              tester: 'dev.coder',
            },
          },
        },
      },
      {
        configPath: '/tmp/playbook.config.yaml',
        stored: structuralProjection(initial),
      },
    );

    expect(reopened.captain).not.toHaveProperty('subagentEffort');
    expect(reopened.players[0].agent.subagentEffort).toBe('max');
    expect(reopened.catalog.code.roles.coder).not.toHaveProperty(
      'subagentEffort',
    );
    expect(reopened.catalog.code.roles.reviewer.subagentEffort).toBe(
      'minimal',
    );
    expect(reopened.catalog.code.roles.tester.subagentEffort).toBe('max');
    expect(structuralProjection(reopened)).toEqual(
      structuralProjection(initial),
    );
  });

  it('retunes a role subagent effort through a --with overlay', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-subagent-effort-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const overlayPath = join(root, 'deep-subagents.yaml');
    const source = [
      'captain: claude',
      'players:',
      '  dev.coder: { adapter: claude, subagentEffort: low }',
      'playbooks:',
      '  code:',
      '    from: mod://code',
      '    roles: { coder: dev.coder, reviewer: dev.coder, tester: dev.coder }',
      '',
    ].join('\n');
    const overlay = [
      'playbooks:',
      '  code:',
      '    roles:',
      '      coder: { player: dev.coder, subagentEffort: xhigh }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    await writeFile(overlayPath, overlay, 'utf8');

    const plan: any = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      ...load,
    });

    expect(plan.catalog.code.roles.coder.subagentEffort).toBe('xhigh');
    expect(plan.catalog.code.roles.reviewer.subagentEffort).toBe('low');
    expect(await readFile(configPath, 'utf8')).toBe(source);
    expect(await readFile(overlayPath, 'utf8')).toBe(overlay);
  });

  it.each([
    ['blank', '  '],
    ['non-string', 7],
    ['true', true],
  ])('refuses a %s role subagent effort before registry work', async (_case, value) => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        effortConfig({
          coder: { player: 'dev.coder', subagentEffort: value },
          reviewer: 'dev.coder',
          tester: 'dev.coder',
        }),
        { prepareRegistryModule, loadModule },
      ),
    ).rejects.toThrow(
      'playbooks.code.roles.coder.subagentEffort must be a nonblank string or false for provider-default',
    );
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a role binding',
      {
        captain: 'claude',
        players: { 'dev.coder': 'opencode' },
        playbooks: {
          code: {
            from: 'mod://code',
            roles: { coder: { player: 'dev.coder', subagentEffort: 'high' } },
          },
        },
      },
    ],
    [
      'a player block',
      {
        captain: 'claude',
        players: { 'dev.coder': { adapter: 'opencode', subagentEffort: 'high' } },
        playbooks: {
          code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
        },
      },
    ],
  ])(
    'rejects a subagent effort on an OpenCode player in %s before registry work',
    async (_case, config) => {
      const prepareRegistryModule = vi.fn();
      const loadModule = vi.fn();
      await expect(
        launchConfig.normalizeLaunchPlan(config, {
          prepareRegistryModule,
          loadModule,
        }),
      ).rejects.toThrow(/subagentEffort is not supported for adapter "opencode"/);
      expect(prepareRegistryModule).not.toHaveBeenCalled();
      expect(loadModule).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'beside a block that switched delegation off',
      { adapter: 'claude', subagentModel: false, subagentEffort: 'high' },
      /subagentEffort for adapter "claude" requires subagentModel/,
    ],
    [
      'at the orchestration effort',
      { adapter: 'claude', subagentEffort: 'ultracode' },
      /subagentEffort for adapter "claude" must be one of/,
    ],
  ])('rejects a subagent effort %s before registry work', async (_case, block, message) => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(
        {
          captain: 'claude',
          players: { 'dev.coder': block },
          playbooks: {
            code: { from: 'mod://code', roles: { coder: 'dev.coder' } },
          },
        },
        { prepareRegistryModule, loadModule },
      ),
    ).rejects.toThrow(message);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });
});

describe('module locations supplied at launch (PBCLI-95)', () => {
  function fromlessConfig() {
    return {
      captain: 'claude',
      players: { 'dev.coder': 'codex' },
      playbooks: { code: { roles: { coder: 'dev.coder' } } },
    };
  }

  async function storedFor(from: string) {
    const plan = await launchConfig.normalizeLaunchPlan(
      {
        ...oneRoleConfig(),
        playbooks: { code: { from, roles: { coder: 'dev.coder' } } },
      },
      { loadModule: async () => ({ default: entry('code', ['coder']) }) },
    );
    return structuralProjection(plan);
  }

  it('composes and stores a supplied module for a config naming no from', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-supplied-module-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    const source = [
      'captain: claude',
      'players: { dev.coder: codex }',
      'playbooks:',
      '  code: { roles: { coder: dev.coder } }',
      '',
    ].join('\n');
    await writeFile(configPath, source, 'utf8');
    const prepared: unknown[] = [];
    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));

    const plan = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      modules: Object.freeze({ code: 'mod://environment/code' }),
      prepareRegistryModule: async (request: any) => {
        prepared.push(request);
        return request.from;
      },
      loadModule,
    });

    expect(prepared).toEqual([
      {
        id: 'code',
        from: 'mod://environment/code',
        authoredFrom: 'mod://environment/code',
        configPath,
      },
    ]);
    expect(loadModule.mock.calls).toEqual([['mod://environment/code']]);
    expect(plan.catalog.code.from).toBe('mod://environment/code');
    expect(structuralProjection(plan).catalog.code.from).toBe(
      'mod://environment/code',
    );
    expect(executionConfigFromPlan(plan).catalog.code.from).toBe(
      'mod://environment/code',
    );
    // Nothing supplied is ever written to the config.
    expect(await readFile(configPath, 'utf8')).toBe(source);
  });

  it.each([
    ['absolute path', '/srv/environment/code.mjs', pathToFileURL('/srv/environment/code.mjs').href],
    ['file URL', 'file:///srv/environment/code.mjs', 'file:///srv/environment/code.mjs'],
    ['bare package', '@sublang/playbook/code/registry', '@sublang/playbook/code/registry'],
  ])('canonicalizes a supplied %s by the configured-module rules', async (_case, supplied, expected) => {
    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));
    const plan = await launchConfig.normalizeLaunchPlan(fromlessConfig(), {
      modules: { code: supplied },
      configPath: '/elsewhere/playbook.config.yaml',
      prepareRegistryModule: async ({ from }: { from: string }) => from,
      loadModule,
    });
    expect(loadModule.mock.calls).toEqual([[expected]]);
    expect(plan.catalog.code.from).toBe(expected);
  });

  it('lets a supplied module win over the file from', async () => {
    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));
    const plan = await launchConfig.normalizeLaunchPlan(oneRoleConfig(), {
      modules: { code: 'mod://supplied' },
      loadModule,
    });
    expect(loadModule.mock.calls).toEqual([['mod://supplied']]);
    expect(plan.catalog.code.from).toBe('mod://supplied');
  });

  it.each([
    [
      'a module naming no enabled playbook',
      oneRoleConfig(),
      { cod: 'mod://code' },
      'a module was supplied for "cod", which names no enabled playbook',
    ],
    [
      'a relative module path',
      fromlessConfig(),
      { code: './code.mjs' },
      /module supplied for code is a relative path/,
    ],
    [
      'a blank module',
      fromlessConfig(),
      { code: ' ' },
      /module supplied for code must be a canonical trimmed module specifier/,
    ],
    [
      'a non-string module',
      fromlessConfig(),
      { code: 7 },
      /module supplied for code must be a canonical trimmed module specifier/,
    ],
    [
      'a non-record modules option',
      fromlessConfig(),
      ['mod://code'],
      /modules must be a record from playbook id to module specifier/,
    ],
    [
      'a malformed from beside a supplied module',
      {
        ...oneRoleConfig(),
        playbooks: { code: { from: ' mod://code', roles: { coder: 'dev.coder' } } },
      },
      { code: 'mod://code' },
      /playbooks\.code\.from must be a canonical trimmed module specifier/,
    ],
    [
      'neither a supplied module nor from',
      fromlessConfig(),
      undefined,
      'playbooks.code names no module: set playbooks.code.from or supply a module for code (--module code=<specifier>)',
    ],
  ])('rejects %s before preparation or import', async (_case, config, modules, message) => {
    const prepareRegistryModule = vi.fn();
    const loadModule = vi.fn();
    await expect(
      launchConfig.normalizeLaunchPlan(config, {
        modules,
        prepareRegistryModule,
        loadModule,
      }),
    ).rejects.toThrow(message);
    expect(prepareRegistryModule).not.toHaveBeenCalled();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('reopens a config naming no from on the module the session records', async () => {
    const stored = await storedFor('mod://recorded');
    const plan = await launchConfig.normalizeSelectedLaunchPlanDataOnly(
      fromlessConfig(),
      { stored },
    );
    expect(plan.catalog.code.from).toBe('mod://recorded');
  });

  it('reopens with a supplied module only when it equals the stored one', async () => {
    const stored = await storedFor('mod://recorded');
    const same = await launchConfig.normalizeSelectedLaunchPlanDataOnly(
      oneRoleConfig(),
      { stored, modules: { code: 'mod://recorded' } },
    );
    expect(same.catalog.code.from).toBe('mod://recorded');
    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(fromlessConfig(), {
        stored,
        modules: { code: 'mod://elsewhere' },
      }),
    ).rejects.toThrow(
      'the module supplied for code differs from the stored structural projection',
    );
    // A present from still has to equal the stored module, as before.
    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(oneRoleConfig(), {
        stored,
      }),
    ).rejects.toThrow(
      'playbooks.code.from changed from the stored structural projection',
    );
  });

  it('skips a current playbook the session does not hold and refuses an id the config lacks on a reopen', async () => {
    const stored = await storedFor('mod://recorded');
    const withAdded = () => ({
      ...fromlessConfig(),
      playbooks: {
        ...fromlessConfig().playbooks,
        added: { from: 'mod://added', roles: {} },
      },
    });
    const plan = await launchConfig.normalizeSelectedLaunchPlanDataOnly(
      withAdded(),
      { stored, modules: { added: 'mod://elsewhere' } },
    );
    expect(Object.keys(plan.catalog)).toEqual(['code']);
    await expect(
      launchConfig.normalizeSelectedLaunchPlanDataOnly(fromlessConfig(), {
        stored,
        modules: { added: 'mod://added' },
      }),
    ).rejects.toThrow(
      'a module was supplied for "added", which names no enabled playbook',
    );

    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));
    const selectedMembers = { playbookIds: ['code'], playerIds: ['dev.coder'] };
    const selected = await launchConfig.normalizeLaunchPlan(withAdded(), {
      selectedMembers,
      modules: { code: 'mod://recorded', added: 'mod://elsewhere' },
      loadModule,
    });
    expect(loadModule.mock.calls).toEqual([['mod://recorded']]);
    expect(Object.keys(selected.catalog)).toEqual(['code']);
    loadModule.mockClear();
    await expect(
      launchConfig.normalizeLaunchPlan(withAdded(), {
        selectedMembers,
        modules: { code: 'mod://recorded', ghost: 'mod://ghost' },
        loadModule,
      }),
    ).rejects.toThrow(
      'a module was supplied for "ghost", which names no enabled playbook',
    );
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('counts a playbook an overlay adds as current on a reopen', async () => {
    const stored = await storedFor('mod://recorded');
    const root = await mkdtemp(join(tmpdir(), 'playbook-supplied-reopen-'));
    tempDirs.push(root);
    const configPath = join(root, 'playbook.config.yaml');
    await writeFile(
      configPath,
      [
        'captain: claude',
        'players: { dev.coder: codex }',
        'playbooks:',
        '  code: { roles: { coder: dev.coder } }',
        '',
      ].join('\n'),
      'utf8',
    );
    const overlayPath = join(root, 'added.yaml');
    await writeFile(
      overlayPath,
      'playbooks:\n  added: { from: "mod://added", roles: {} }\n',
      'utf8',
    );
    const modules = { code: 'mod://recorded', added: 'mod://elsewhere' };

    const dataOnly = await launchConfig.loadSelectedLaunchPlanDataOnly({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      structuralProjection: stored,
      modules,
    });
    expect(Object.keys(dataOnly.catalog)).toEqual(['code']);
    expect(dataOnly.catalog.code.from).toBe('mod://recorded');
    await expect(
      launchConfig.loadSelectedLaunchPlanDataOnly({
        userConfigPath: configPath,
        structuralProjection: stored,
        modules,
      }),
    ).rejects.toThrow(
      'a module was supplied for "added", which names no enabled playbook',
    );

    const loadModule = vi.fn(async () => ({
      default: entry('code', ['coder']),
    }));
    const selected = await launchConfig.loadLaunchPlan({
      userConfigPath: configPath,
      overlayPaths: [overlayPath],
      selectedMembers: { playbookIds: ['code'], playerIds: ['dev.coder'] },
      modules,
      loadModule,
    });
    expect(loadModule.mock.calls).toEqual([['mod://recorded']]);
    expect(Object.keys(selected.catalog)).toEqual(['code']);
  });
});


describe('skill configuration across host projections (DR-092)', () => {
  it('anchors every declaring layer, inherits shared lists, replaces agent lists and reopens only selected members', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-skills-config-'));
    tempDirs.push(root);
    const configPath = join(root, 'primary', 'playbook.yaml');
    const overlayPath = join(root, 'overlay', 'override.yaml');
    await mkdir(dirname(configPath), { recursive: true });
    await mkdir(dirname(overlayPath), { recursive: true });
    const original = JSON.stringify({ ...oneRoleConfig(), skills: ['./shared'], captain: { adapter: 'claude', skills: ['./captain/SKILL.md'] } });
    await writeFile(configPath, original);
    const loadModule = moduleLoader({ 'mod://code': entry('code', ['coder']) });
    const initial = await launchConfig.loadLaunchPlan({ userConfigPath: configPath, loadModule });
    expect(initial.captain.skills).toEqual([join(root, 'primary/captain/SKILL.md')]);
    expect(initial.players[0].agent.skills).toEqual([join(root, 'primary/shared')]);
    const projected = launchConfig.projectTmuxConfig(initial);
    expect(projected.players[0].skills).toEqual(initial.players[0].agent.skills);
    expect(projected.captain.options.sessionAgents.players['dev.coder'].skills).toEqual(initial.players[0].agent.skills);
    expect(executionConfigFromPlan(initial).players[0].skills).toEqual(initial.players[0].agent.skills);
    await writeFile(overlayPath, JSON.stringify({ skills: ['./changed'], captain: { skills: [] }, players: { ignored: { skills: 42 } } }));
    const selected = await launchConfig.loadSelectedLaunchPlanDataOnly({ userConfigPath: configPath, overlayPaths: [overlayPath], structuralProjection: structuralProjection(initial) });
    expect(selected.captain.skills).toEqual([]);
    expect(selected.players[0].agent.skills).toEqual([join(root, 'overlay/changed')]);
    await writeFile(overlayPath, JSON.stringify({ skills: ['./changed'], players: { 'dev.coder': { adapter: 'codex', skills: ['./own/SKILL.md'] } } }));
    const overlaid = await launchConfig.loadLaunchPlan({ userConfigPath: configPath, overlayPaths: [overlayPath], loadModule });
    expect(overlaid.captain.skills).toEqual(initial.captain.skills);
    expect(overlaid.players[0].agent.skills).toEqual([join(root, 'overlay/own/SKILL.md')]);
    expect(await readFile(configPath, 'utf8')).toBe(original);
  });

  it.each([null, 'path', [1], [''], ['a\0b']].map(skills => [skills]))('rejects malformed skill lists before registry imports: %j', async skills => {
    const loadModule = vi.fn();
    await expect(launchConfig.normalizeLaunchPlan({ ...oneRoleConfig(), skills }, { loadModule })).rejects.toThrow(/skills/);
    expect(loadModule).not.toHaveBeenCalled();
  });
});


it('refuses config relocation that would retarget any shared or agent skill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'playbook-skill-relocation-'));
  tempDirs.push(root);
  const oldPath = join(root, 'old', 'config.yaml');
  const newPath = join(root, 'new', 'config.yaml');
  await mkdir(dirname(oldPath), { recursive: true });
  const source = JSON.stringify({ ...oneRoleConfig(), skills: ['./shared'], captain: { adapter: 'claude', skills: ['./captain'] }, players: { 'dev.coder': { adapter: 'codex', skills: ['./worker'] } } });
  await writeFile(oldPath, source);
  expect(() => launchConfig.relocateLegacyUserConfig(newPath, oldPath, () => {})).toThrow(/skills\[0\].*captain.skills\[0\].*players.dev.coder.skills\[0\]/);
  expect(await readFile(oldPath, 'utf8')).toBe(source);
  await expect(access(newPath)).rejects.toThrow();
});


describe('independent Ultracode tuning', () => {
  const load = { loadModule: moduleLoader({ 'mod://ultra': entry('ultra', ['coder']) }) };
  const config = (ultracode: unknown, adapter = 'codex') => ({
    captain: { adapter, ultracode: false },
    players: { 'dev.coder': { adapter, effort: 'high', ultracode: false } },
    playbooks: { ultra: { from: 'mod://ultra', roles: { coder: { player: 'dev.coder', ultracode } } } },
  });
  it('preserves disabled tuning independently of effort through both projections', async () => {
    const plan: any = await launchConfig.normalizeLaunchPlan(config(false), load);
    expect(plan.captain.ultracode).toBe(false);
    expect(plan.players[0].agent.ultracode).toBe(false);
    expect(plan.catalog.ultra.roles.coder.ultracode).toBe(false);
    expect(plan.catalog.ultra.roles.coder.effort).toEqual({ kind: 'value', value: 'high' });
    const execution: any = executionConfigFromPlan(plan);
    expect(execution.players[0].ultracode).toBe(false);
    expect(JSON.stringify(structuralProjection(plan))).not.toContain('ultracode');
    const projected: any = launchConfig.projectTmuxConfig(plan);
    expect(projected.captain.options.sessionAgents.captain.ultracode).toBe(false);
    await expect(launchConfig.normalizeHostConfig(projected)).resolves.toBeDefined();
  });
  it('preserves enabled tuning with independent effort and resets it on ordinary reopen', async () => {
    const initial: any = await launchConfig.normalizeLaunchPlan(config(true, 'claude'), load);
    expect(initial.catalog.ultra.roles.coder).toMatchObject({ ultracode: true, effort: { kind: 'value', value: 'high' } });
    const projected: any = launchConfig.projectTmuxConfig(initial);
    expect(projected.captain.options.playbooks.ultra.roles.coder.ultracode).toBe(true);
    const reopened: any = await launchConfig.normalizeSelectedLaunchPlanDataOnly(config(false, 'claude'), {
      configPath: '/tmp/playbook.config.yaml', stored: structuralProjection(initial),
    });
    expect(reopened.catalog.ultra.roles.coder.ultracode).toBe(false);
    expect(structuralProjection(reopened)).toEqual(structuralProjection(initial));
  });
  it('carries an explicit off beside the legacy effort through the role and host', async () => {
    const authored = config(false, 'claude');
    authored.players['dev.coder'].effort = 'ultracode';
    const plan: any = await launchConfig.normalizeLaunchPlan(authored, load);
    const projected: any = launchConfig.projectTmuxConfig(plan);
    expect(projected.players[0]).toMatchObject({ effort: 'ultracode', ultracode: false });
    expect(executionConfigFromPlan(plan).catalog.ultra.roles.coder)
      .toMatchObject({ effort: { kind: 'value', value: 'ultracode' }, ultracode: false });
  });
  it('rejects enabled Ultracode on an incapable adapter before registry work', async () => {
    await expect(launchConfig.normalizeLaunchPlan(config(true), load)).rejects.toThrow(/ultracode is not supported for adapter "codex"/);
  });
  it('rejects nonboolean Ultracode', async () => {
    await expect(launchConfig.normalizeLaunchPlan(config('yes'), load)).rejects.toThrow(/ultracode must be a boolean/);
  });
});
