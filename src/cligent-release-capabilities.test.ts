// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// RELEASE-29: mutation-sensitive coverage for the complete cligent release
// capability guard. Each fixture removes or narrows one public capability;
// the guard must go red and name the boundary Playbook would lose.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { checkCligentReleaseCapabilities } from '../scripts/cligent-release-capabilities.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'cligent-surface-'));
  roots.push(root);
  return root;
}

function write(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

interface FixtureShape {
  readonly readinessSignature?: string;
  readonly readinessState?: string;
  readonly readinessSpec?: string;
  readonly readinessGuidance?: string;
  readonly readinessDiagnostic?: string;
  readonly readinessRuntime?: string;
  readonly runtimeApprovalHandler?: string;
  readonly rootApprovalDecision?: string;
  readonly rootApprovalRequest?: string;
  readonly approvalEnvelope?: string;
  readonly approvalHandler?: string;
  readonly emitReply?: string;
  readonly resumeToken?: string;
  readonly captainErrorCode?: string;
  readonly playerErrorCode?: string;
  readonly prepareDispose?: string;
  readonly callPlayer?: string;
  readonly callCaptain?: string;
  readonly tuningSelection?: string;
  readonly settingsModel?: string;
  readonly settingsEffort?: string;
  readonly settingsFastMode?: string;
  readonly settingsUltracode?: string;
  readonly settingsSubagentModel?: string;
  readonly settingsSubagentEffort?: string;
  readonly rootEffort?: string;
  readonly rootPermissionPolicy?: string;
  readonly settingsInstruction?: string;
  readonly settingsPermissions?: string;
  readonly settingsBrowser?: string;
  readonly settingsSkills?: string;
  readonly settingsNativeSkills?: string;
  readonly settingsMcpServers?: string;
  readonly rootAttachment?: string;
  readonly rootMcpServerConfig?: string;
  readonly rootMcpServers?: string;
  readonly playerAttachments?: string;
  readonly captainAttachments?: string;
  readonly playerSettings?: string;
  readonly captainSettings?: string;
  readonly playerResume?: string;
  readonly captainResume?: string;
  readonly captainAllowedTools?: string;
  readonly settingsError?: string;
  readonly settingsPredicate?: string;
  readonly fastModeAssertion?: string;
  readonly fastModeAssertionRuntime?: boolean;
  readonly fastModeAssertionSemantics?: boolean;
  readonly subagentModelAssertion?: string;
  readonly subagentModelAssertionRuntime?: boolean;
  readonly subagentModelAssertionSemantics?: boolean;
  readonly nativeSkillLookup?: string;
  readonly nativeSkillLookupRuntime?: boolean;
  readonly nativeSkillLookupSemantics?: boolean;
  readonly launchManagedSignature?: string;
  readonly runManagedSignature?: string;
  readonly launchManagedRuntime?: boolean;
  readonly runManagedRuntime?: boolean;
  readonly launchWorkDirOwnership?: string;
  readonly sessionWorkDirOwnership?: string;
  readonly attachSignal?: string;
  readonly attachCallback?: string;
  readonly attachSignature?: string;
  readonly segmentedPlayerIds?: boolean;
  readonly emptyRosterConfig?: boolean;
  readonly emptyRosterRuntime?: boolean;
  readonly defaultModelsRuntime?: string;
  readonly ultracodeSupportRuntime?: string;
  readonly ultracodeConfigRuntime?: 'preserve' | 'drop-true' | 'drop-false';
}

// A minimal stand-in for the published package: the same `exports` map entry
// the shell resolves, the same interface names, and — as in the real package —
// unrelated declarations that also spell `resumeToken` and `emitReply`, which
// is what made the substring scan unfalsifiable.
function fixtureCligent(root: string, shape: FixtureShape = {}): string {
  const {
    readinessSignature = "export declare function getAgentRuntimeReadiness(agent: 'claude' | 'codex' | 'opencode', options?: { mode?: 'managed' | 'external' }): Promise<readonly AgentRuntimeReadiness[]>;",
    readinessState = "readonly state: 'satisfied' | 'missing' | 'unsupported' | 'untested' | 'unknown';",
    readinessSpec = 'readonly spec: string;',
    readinessGuidance = `readonly guidance:
      | { readonly kind: 'none' }
      | { readonly kind: 'command' }
      | { readonly kind: 'host'; readonly owner: string; readonly path: string }
      | { readonly kind: 'manual' };`,
    readinessDiagnostic = 'readonly diagnostic?: string;',
    readinessRuntime = `export async function getAgentRuntimeReadiness(agent, options = {}) {
  return AGENT_RUNTIME_TARGETS[agent]
    .filter(target => options.mode !== 'external' || target.kind !== 'cli')
    .map(target => ({ target, state: 'missing', repair: { spec: target.repairSpec,
      guidance: { kind: 'host', owner: '@sublang/playbook', path: '/fixture/playbook' } },
      diagnostic: target.package + ' missing; repair the owning Playbook installation' }));
}`,
    runtimeApprovalHandler = 'readonly approvalHandler?: TmuxPlayApprovalHandler;',
    rootApprovalDecision = "export type ApprovalDecision = 'allow_once' | 'deny';",
    rootApprovalRequest = `export interface ApprovalRequest {
      readonly id: string; readonly kind: 'tool';
      readonly agent: import('../../index.js').AgentType;
      readonly sessionId: string; readonly toolUseId: string; readonly toolName: string;
      readonly input: Readonly<Record<string, unknown>>;
      readonly reason?: string; readonly details?: Readonly<Record<string, unknown>>;
      readonly choices: readonly ApprovalDecision[];
      readonly createdAt: number; readonly expiresAt: number;
    }`,
    approvalEnvelope = 'export interface TmuxPlayApprovalRequest { readonly request: ApprovalRequest; readonly turnId: number; readonly actorId: string; readonly invocationId: string; }',
    approvalHandler = 'export type TmuxPlayApprovalHandler = (request: TmuxPlayApprovalRequest, context: { readonly signal: AbortSignal }) => Promise<ApprovalDecision>;',
    emitReply = 'emitReply(text: string): Promise<void>;',
    resumeToken = 'readonly resumeToken?: string;',
    captainErrorCode = "readonly errorCode?: 'SESSION_RESUME_REJECTED';",
    playerErrorCode = "readonly errorCode?: 'SESSION_RESUME_REJECTED';",
    prepareDispose = 'prepareDispose?(): Promise<void>;',
    callPlayer =
      'callPlayer(playerId: string, prompt: string, options?: CallPlayerOptions): Promise<unknown>;',
    callCaptain =
      'callCaptain(prompt: string, options?: CallCaptainOptions): Promise<CaptainRunResult>;',
    tuningSelection = `export type TuningSelection<T extends string = string> =
      | { readonly kind: 'value'; readonly value: T }
      | { readonly kind: 'provider-default' };`,
    settingsModel = 'readonly model: TuningSelection;',
    settingsEffort = 'readonly effort: TuningSelection<Effort>;',
    settingsFastMode = 'readonly fastMode?: boolean;',
    settingsUltracode = 'readonly ultracode?: boolean;',
    settingsSubagentModel = 'readonly subagentModel?: string;',
    settingsSubagentEffort = 'readonly subagentEffort?: Effort;',
    rootEffort = `export type Effort =
      | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      | 'ultra' | 'ultracode';`,
    rootPermissionPolicy = `export interface PermissionPolicy {
      mode?: 'auto' | 'bypass';
      fileWrite?: 'allow' | 'ask' | 'deny';
      shellExecute?: 'allow' | 'ask' | 'deny';
      networkAccess?: 'allow' | 'ask' | 'deny';
      writablePaths?: string[];
    }`,
    settingsInstruction = 'readonly instruction?: string;',
    settingsPermissions = 'readonly permissions?: PermissionPolicy;',
    settingsBrowser = 'readonly browser?: boolean;',
    settingsSkills = 'readonly skills?: readonly string[];',
    settingsNativeSkills = 'readonly nativeSkills?: boolean;',
    settingsMcpServers = 'readonly mcpServers?: McpServers;',
    rootAttachment = 'export interface Attachment { readonly path: string; readonly mimeType?: string; }',
    rootMcpServerConfig = `export type McpServerConfig = {
      readonly type: 'stdio';
      readonly command: string;
      readonly args?: readonly string[];
      readonly env?: Readonly<Record<string, string>>;
    } | {
      readonly type: 'http';
      readonly url: string;
      readonly headers?: Readonly<Record<string, string>>;
    };`,
    rootMcpServers = 'export type McpServers = Readonly<Record<string, McpServerConfig>>;',
    playerAttachments = 'readonly attachments?: readonly Attachment[];',
    captainAttachments = 'readonly attachments?: readonly Attachment[];',
    playerSettings = 'readonly settings?: AgentCallSettings;',
    captainSettings = 'readonly settings?: AgentCallSettings;',
    playerResume = 'readonly resume?: string | false;',
    captainResume = 'readonly resume?: string | false;',
    captainAllowedTools = 'readonly allowedTools?: readonly string[];',
    settingsError = `export declare class AgentCallSettingsError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause?: unknown);
}`,
    settingsPredicate =
      'export declare function isAgentCallSettingsError(error: unknown): error is AgentCallSettingsError;',
    fastModeAssertion =
      "export declare function assertFastModeSupported(agent: AgentType | 'claude', path?: string): void;",
    fastModeAssertionRuntime = true,
    fastModeAssertionSemantics = true,
    subagentModelAssertion =
      "export declare function assertSubagentModelSupported(agent: AgentType | 'claude', path?: string): void;",
    subagentModelAssertionRuntime = true,
    subagentModelAssertionSemantics = true,
    nativeSkillLookup = `export interface NativeSkillSupport {
  readonly folders: { readonly project: string; readonly user: string };
  readonly disableSupported: boolean;
  readonly notes: string;
}
export declare function getNativeSkillSupport(agent: string): NativeSkillSupport | undefined;`,
    nativeSkillLookupRuntime = true,
    nativeSkillLookupSemantics = true,
    launchManagedSignature =
      'export declare function launchManagedTmuxPlay(options: LaunchManagedTmuxPlayOptions): Promise<PreparedManagedTmuxPlayLaunch>;',
    runManagedSignature =
      'export declare function runManagedTmuxPlaySession(options: ManagedTmuxPlaySessionOptions): Promise<void>;',
    launchManagedRuntime = true,
    runManagedRuntime = true,
    launchWorkDirOwnership =
      'readonly workDirOwnedByLauncher: boolean;',
    sessionWorkDirOwnership =
      'readonly workDirOwnedByLauncher: boolean;',
    attachSignal = 'readonly signal?: AbortSignal;',
    attachCallback = 'readonly beforeNativeAttach?: () => void;',
    attachSignature =
      'attach(options?: ManagedTmuxPlayAttachOptions): Promise<void>;',
    segmentedPlayerIds = true,
    emptyRosterConfig = true,
    emptyRosterRuntime = true,
    defaultModelsRuntime = "export function defaultAgentModels() { return { model: 'primary', subagentModel: 'child' }; }",
    ultracodeSupportRuntime = "export function isUltracodeSupported(adapter) { return adapter === 'claude' || adapter === 'claude-code'; }",
    ultracodeConfigRuntime = 'preserve',
  } = shape;
  const packageRoot = join(root, 'cligent');
  write(
    join(packageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: '@sublang/cligent',
        version: '0.41.0',
        type: 'module',
        exports: {
          '.': {
            import: './dist/index.js',
            types: './dist/index.d.ts',
          },
          './tmux-play': {
            import: './dist/app/tmux-play/index.js',
            types: './dist/app/tmux-play/index.d.ts',
          },
        },
      },
      undefined,
      2,
    )}\n`,
  );
  const tmuxPlay = join(packageRoot, 'dist', 'app', 'tmux-play');
  write(
    join(packageRoot, 'dist', 'index.js'),
    `${
      fastModeAssertionRuntime
        ? `export const FAST_MODE_SUPPORT = Object.freeze({
  'claude-code': Object.freeze({ requestSupported: true }),
  codex: Object.freeze({ requestSupported: true }),
  opencode: Object.freeze({ requestSupported: false }),
});
export function assertFastModeSupported(agent, path = 'fastMode') {
  ${
    fastModeAssertionSemantics
      ? `const canonical = agent === 'claude' ? 'claude-code' : agent;
  if (FAST_MODE_SUPPORT[canonical]?.requestSupported !== true) {
    throw new Error(path + ' is not supported for adapter ' + agent);
  }`
      : ''
  }
}
`
        : ''
    }${
      subagentModelAssertionRuntime
        ? `export const SUBAGENT_MODEL_SUPPORT = Object.freeze({
  'claude-code': Object.freeze({ requestSupported: true }),
  codex: Object.freeze({ requestSupported: true }),
  opencode: Object.freeze({ requestSupported: false }),
});
export function assertSubagentModelSupported(agent, path = 'subagentModel') {
  ${
    subagentModelAssertionSemantics
      ? `const canonical = agent === 'claude' ? 'claude-code' : agent;
  if (SUBAGENT_MODEL_SUPPORT[canonical]?.requestSupported !== true) {
    throw new Error(path + ' is not supported for adapter ' + agent);
  }`
      : ''
  }
}
`
        : ''
    }${
      nativeSkillLookupRuntime
        ? `const folders = Object.freeze({ project: '.agents/skills', user: '~/.agents/skills' });
export const NATIVE_SKILL_SUPPORT = Object.freeze({
  'claude-code': Object.freeze({ folders, disableSupported: true, notes: '' }),
  codex: Object.freeze({ folders, disableSupported: true, notes: '' }),
  opencode: Object.freeze({ folders, disableSupported: true, notes: '' }),
});
export function getNativeSkillSupport(agent) {
  ${
    nativeSkillLookupSemantics
      ? `const canonical = agent === 'claude' ? 'claude-code' : agent;
  return Object.hasOwn(NATIVE_SKILL_SUPPORT, canonical) ? NATIVE_SKILL_SUPPORT[canonical] : undefined;`
      : 'return NATIVE_SKILL_SUPPORT[agent];'
  }
}
`
        : ''
    }${defaultModelsRuntime}
${ultracodeSupportRuntime}
export const AGENT_RUNTIME_TARGETS = {
  claude: [{ kind: 'peer', package: '@anthropic-ai/claude-agent-sdk', repairSpec: '@anthropic-ai/claude-agent-sdk@1.0.0' }],
  codex: [{ kind: 'peer', package: '@openai/codex-sdk', repairSpec: '@openai/codex-sdk@1.0.0' }],
  opencode: [
    { kind: 'peer', package: '@opencode-ai/sdk', repairSpec: '@opencode-ai/sdk@1.0.0' },
    { kind: 'cli', package: 'opencode-ai', repairSpec: 'opencode-ai@1.0.0' },
  ],
};
${readinessRuntime}
export {};
`,
  );
  write(
    join(packageRoot, 'dist', 'index.d.ts'),
    `export type { Effort, PermissionPolicy, Attachment, McpServerConfig, McpServers, ApprovalDecision, ApprovalRequest } from './app/tmux-play/contract.js';
export type AgentType = 'claude-code' | 'codex' | 'opencode';
export interface AgentRuntimeReadiness {
  ${readinessState}
  readonly repair: { ${readinessSpec} ${readinessGuidance} };
  ${readinessDiagnostic}
}
${readinessSignature}
${fastModeAssertion}
${subagentModelAssertion}
${nativeSkillLookup}
`,
  );
  write(
    join(tmuxPlay, 'index.js'),
    `import { readFileSync } from 'node:fs';
export async function loadTmuxPlayConfig({ configPath }) {
  const text = readFileSync(configPath, 'utf8');
  if (/^\\s*players:\\s*\\[\\s*\\]\\s*$/m.test(text)) {
    ${emptyRosterConfig ? '' : "throw new Error('empty player roster is unsupported');"}
    return {
      path: configPath,
      config: {
        captain: {
          from: '@sublang/cligent/captains/fanout',
          adapter: 'claude',
          options: {},
        },
        players: [],
        layout: { initialVisible: [], columnWeights: [1] },
      },
    };
  }
  const id = /- id:\\s*([^\\s]+)/.exec(text)?.[1];
  if (!id) throw new Error('fixture config has no player id');
  ${segmentedPlayerIds ? '' : "if (id.includes('.')) throw new Error('invalid player id');"}
  return {
    path: configPath,
    config: {
      captain: {
        from: '@sublang/cligent/captains/fanout',
        adapter: 'claude',
        options: {},
      },
      players: [{ id, ...(${ultracodeConfigRuntime !== 'drop-true'} && /ultracode: true/.test(text) ? { ultracode: true } : ${ultracodeConfigRuntime !== 'drop-false'} && /ultracode: false/.test(text) ? { ultracode: false } : {}) }],
      layout: { initialVisible: [id], columnWeights: [1, 1] },
    },
  };
}
export async function createTmuxPlayRuntime({ captain, players }) {
  ${emptyRosterRuntime ? '' : "if (players.length === 0) throw new Error('empty runtime roster is unsupported');"}
  const session = {
    signal: new AbortController().signal,
    players,
    async emitStatus() {},
    async emitTelemetry() {},
    async setVisiblePlayers(ids) {
      if (players.length !== 0 || ids.length !== 0) {
        throw new Error('fixture only supports empty visibility');
      }
    },
  };
  await captain.init?.(session);
  return { async dispose() {} };
}
${
  launchManagedRuntime
    ? `export async function launchManagedTmuxPlay() {
  throw new Error('fixture managed launch must not run');
}`
    : ''
}
${
  runManagedRuntime
    ? `export async function runManagedTmuxPlaySession() {
  throw new Error('fixture managed session must not run');
}`
    : ''
}
`,
  );
  write(
    join(tmuxPlay, 'index.d.ts'),
    "export * from './contract.js';\nexport * from './launcher.js';\nexport * from './session.js';\nexport declare function loadTmuxPlayConfig(options: { configPath: string }): Promise<{ path: string; config: { players: { id: string }[] } }>;\nexport declare function createTmuxPlayRuntime(options: unknown): Promise<{ dispose(): Promise<void> }>;\n",
  );
  write(join(tmuxPlay, 'contract.js'), 'export {};\n');
  write(
    join(tmuxPlay, 'contract.d.ts'),
    `export type RunStatus = 'ok' | 'aborted' | 'error';
${rootPermissionPolicy}
${rootEffort}
${tuningSelection}
${rootAttachment}
${rootMcpServerConfig}
${rootMcpServers}
${rootApprovalDecision}
${rootApprovalRequest}
${approvalEnvelope}
${approvalHandler}
export interface RunTmuxPlayOptions { ${runtimeApprovalHandler} }
export interface AgentCallSettings {
  ${settingsModel}
  ${settingsEffort}
  ${settingsFastMode}
  ${settingsUltracode}
  ${settingsSubagentModel}
  ${settingsSubagentEffort}
  ${settingsInstruction}
  ${settingsPermissions}
  ${settingsBrowser}
  ${settingsSkills}
  ${settingsNativeSkills}
  ${settingsMcpServers}
}
${settingsError}
${settingsPredicate}
export interface CallCaptainOptions {
  readonly visibility?: 'visible' | 'hidden';
  ${captainResume}
  ${captainAllowedTools}
  ${captainSettings}
  ${captainAttachments}
}
export interface CallPlayerOptions {
  ${playerResume}
  ${playerSettings}
  ${playerAttachments}
}
export interface Captain {
    ${prepareDispose}
}
export interface CaptainContext {
    readonly signal: AbortSignal;
    ${callPlayer}
    ${callCaptain}
    ${emitReply}
}
export interface CaptainRunResult {
    readonly status: RunStatus;
    readonly turnId: number;
    ${resumeToken}
    ${captainErrorCode}
    readonly finalText?: string;
}
export interface PlayerRunResult {
    ${playerErrorCode}
}
`,
  );
  write(join(tmuxPlay, 'launcher.js'), 'export {};\n');
  write(
    join(tmuxPlay, 'launcher.d.ts'),
    `export interface ManagedTmuxPlayLaunchContext {
  ${launchWorkDirOwnership}
}
export interface LaunchManagedTmuxPlayOptions {
  readonly sessionId: string;
  readonly createSessionCommand: (
    context: ManagedTmuxPlayLaunchContext,
  ) => string | Promise<string>;
}
export interface ManagedTmuxPlayAttachOptions {
  ${attachSignal}
  ${attachCallback}
}
export interface PreparedManagedTmuxPlayLaunch {
  ${attachSignature}
}
${launchManagedSignature}
`,
  );
  write(join(tmuxPlay, 'session.js'), 'export {};\n');
  write(
    join(tmuxPlay, 'session.d.ts'),
    `export interface ManagedTmuxPlaySessionOptions {
  ${sessionWorkDirOwnership}
}
${runManagedSignature}
`,
  );
  // The decoys. Both names live on other declarations in the real package
  // too — `resumeToken` on four of them, `emitReply` in record types and doc
  // comments — so their presence proves nothing about the two interfaces.
  write(join(packageRoot, 'dist', 'types.js'), 'export {};\n');
  write(
    join(packageRoot, 'dist', 'types.d.ts'),
    'export interface DonePayload {\n    readonly resumeToken?: string;\n}\n',
  );
  write(join(tmuxPlay, 'records.js'), 'export {};\n');
  write(
    join(tmuxPlay, 'records.d.ts'),
    '/** Emitted by `emitReply`. */\nexport interface CaptainReplyRecord {\n    readonly text: string;\n}\n',
  );
  // Complete unrelated spelling decoys. A declaration-wide name search must
  // remain green after any owning member below is removed or narrowed, which
  // proves that only resolving the actual exported type can satisfy the gate.
  write(
    join(packageRoot, 'dist', 'capability-decoys.d.ts'),
    `export interface UnrelatedCapabilityNames {
  emitReply: unknown;
  resumeToken: unknown;
  errorCode: unknown;
  prepareDispose: unknown;
  callPlayer: unknown;
  callCaptain: unknown;
  resume: unknown;
  allowedTools: unknown;
  settings: unknown;
  model: unknown;
  effort: unknown;
  fastMode: unknown;
  subagentModel: unknown;
  subagentEffort: unknown;
  instruction: unknown;
  permissions: unknown;
  attachments: unknown;
  browser: unknown;
  mcpServers: unknown;
  signal: unknown;
  beforeNativeAttach: unknown;
  attach: unknown;
  workDirOwnedByLauncher: unknown;
  launchManagedTmuxPlay: unknown;
  runManagedTmuxPlaySession: unknown;
  assertFastModeSupported: unknown;
  assertSubagentModelSupported: unknown;
  nativeSkills: unknown;
  getNativeSkillSupport: unknown;
  approvalHandler: unknown;
  invocationId: unknown;
  expiresAt: unknown;
  getAgentRuntimeReadiness: unknown;
  state: unknown;
  spec: unknown;
  guidance: unknown;
  diagnostic: unknown;
}
/** Answers a {@link TmuxPlayApprovalRequest} through a {@link TmuxPlayApprovalHandler}. */
export type ApprovalDecisionDecoy = 'allow_once' | 'deny';
export declare class AgentCallSettingsErrorDecoy {}
export declare function isAgentCallSettingsErrorDecoy(): void;
export type TuningSelectionDecoy =
  | { kind: 'value'; value: string }
  | { kind: 'provider-default' };
`,
  );
  return packageRoot;
}

const NAIVE_REQUIRED_SPELLINGS = [
  'emitReply',
  'resumeToken',
  'errorCode',
  'prepareDispose',
  'callPlayer',
  'callCaptain',
  'resume',
  'allowedTools',
  'settings',
  'model',
  'effort',
  'fastMode',
  'subagentModel',
  'subagentEffort',
  'instruction',
  'permissions',
  'attachments',
  'browser',
  'mcpServers',
  'AgentCallSettingsError',
  'isAgentCallSettingsError',
  'assertFastModeSupported',
  'assertSubagentModelSupported',
  'nativeSkills',
  'getNativeSkillSupport',
  'signal',
  'beforeNativeAttach',
  'attach',
  'workDirOwnedByLauncher',
  'launchManagedTmuxPlay',
  'runManagedTmuxPlaySession',
  "kind: 'value'",
  "kind: 'provider-default'",
  'approvalHandler',
  'TmuxPlayApprovalRequest',
  'TmuxPlayApprovalHandler',
  'invocationId',
  'expiresAt',
  'getAgentRuntimeReadiness',
  'state',
  'spec',
  'guidance',
  'diagnostic',
  "'allow_once' | 'deny'",
] as const;

function naiveDeclarationScanIsGreen(packageRoot: string): boolean {
  const declarations: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && path.endsWith('.d.ts')) {
        declarations.push(readFileSync(path, 'utf8'));
      }
    }
  };
  walk(packageRoot);
  const joined = declarations.join('\n');
  return NAIVE_REQUIRED_SPELLINGS.every((name) => joined.includes(name));
}

function check(packageRoot: string, root: string): ReturnType<typeof checkCligentReleaseCapabilities> {
  return checkCligentReleaseCapabilities({
    cligentRoot: packageRoot,
    workRoot: join(root, 'typecheck'),
  });
}

describe('the cligent release-capability guard', () => {
  it('proves the complete contract against the installed dependency', () => {
    const root = scratch();
    const result = check(join(repoRoot, 'node_modules', '@sublang', 'cligent'), root);

    expect(result.otherDiagnostics).toEqual([]);
    expect(result.unproven).toEqual([]);
    expect(result.proven).toEqual([
      'getAgentRuntimeReadiness signature',
      'AgentRuntimeReadiness.state',
      'AgentRuntimeReadiness.repair.spec',
      'AgentRuntimeReadiness.diagnostic',
      'AgentRuntimeReadiness.repair.guidance',
      'CaptainContext.emitReply',
      'CaptainRunResult.resumeToken',
      'CaptainRunResult.errorCode',
      'PlayerRunResult.errorCode',
      'Captain.prepareDispose',
      'CaptainContext.callPlayer options',
      'CaptainContext.callCaptain options',
      'CallPlayerOptions.resume',
      'CallPlayerOptions.settings',
      'CallCaptainOptions.resume',
      'CallCaptainOptions.allowedTools',
      'CallCaptainOptions.settings',
      'CallPlayerOptions.attachments',
      'CallCaptainOptions.attachments',
      'RunTmuxPlayOptions.approvalHandler',
      'TmuxPlayApprovalRequest',
      'TmuxPlayApprovalHandler',
      'AgentCallSettings.model',
      'AgentCallSettings.effort',
      'AgentCallSettings.fastMode',
      'AgentCallSettings.ultracode',
      'AgentCallSettings.subagentModel',
      'AgentCallSettings.subagentEffort',
      'AgentCallSettings.instruction',
      'AgentCallSettings.permissions',
      'AgentCallSettings.browser',
      'AgentCallSettings.skills',
      'AgentCallSettings.nativeSkills',
      'AgentCallSettings.mcpServers',
      'AgentCallSettingsError',
      'isAgentCallSettingsError',
      'assertFastModeSupported',
      'assertSubagentModelSupported',
      'getNativeSkillSupport',
      'launchManagedTmuxPlay signature',
      'ManagedTmuxPlayLaunchContext.workDirOwnedByLauncher',
      'runManagedTmuxPlaySession signature',
      'ManagedTmuxPlaySessionOptions.workDirOwnedByLauncher',
      'ManagedTmuxPlayAttachOptions.signal',
      'ManagedTmuxPlayAttachOptions.beforeNativeAttach',
      'PreparedManagedTmuxPlayLaunch.attach options',
      'loadTmuxPlayConfig segmented player id',
      'loadTmuxPlayConfig empty player roster',
      'createTmuxPlayRuntime empty player roster',
      'assertFastModeSupported runtime semantics',
      'assertSubagentModelSupported runtime semantics',
      'launchManagedTmuxPlay runtime export',
      'runManagedTmuxPlaySession runtime export',
      'getNativeSkillSupport runtime semantics',
      'provider defaults and independent Ultracode runtime semantics',
      'getAgentRuntimeReadiness runtime verdicts',
    ]);
    expect(result.ok).toBe(true);
    expect(result.specifier).toBe('@sublang/cligent/tmux-play');
  });

  it('passes a complete fixture', () => {
    const root = scratch();
    const result = check(fixtureCligent(root), root);

    expect(result.unproven).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each(['satisfied', 'untested', 'unknown'])('accepts usable %s verdicts without refusal diagnostics', async state => {
    await setImmediate();
    const root = scratch();
    const result = check(fixtureCligent(root, {
      readinessRuntime: `export async function getAgentRuntimeReadiness(agent, options = {}) {
        return AGENT_RUNTIME_TARGETS[agent].filter(target => options.mode !== 'external' || target.kind !== 'cli')
          .map(target => ({ target, state: '${state}', repair: { spec: target.repairSpec, guidance: { kind: 'none', reason: 'ready' } } }));
      }`,
    }), root);
    expect(result.unproven).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each([
    ['missing root probe', { readinessSignature: '' }, 'getAgentRuntimeReadiness signature'],
    ['synchronous root probe', { readinessSignature: "export declare function getAgentRuntimeReadiness(agent: 'claude' | 'codex' | 'opencode', options?: { mode?: 'managed' | 'external' }): readonly AgentRuntimeReadiness[];" }, 'getAgentRuntimeReadiness signature'],
    ['missing external mode', { readinessSignature: "export declare function getAgentRuntimeReadiness(agent: 'claude' | 'codex' | 'opencode', options?: { mode?: 'managed' }): Promise<readonly AgentRuntimeReadiness[]>;" }, 'getAgentRuntimeReadiness signature'],
    ['missing state', { readinessState: '' }, 'AgentRuntimeReadiness.state'],
    ['narrowed state', { readinessState: "readonly state: 'satisfied' | 'missing';" }, 'AgentRuntimeReadiness.state'],
    ['widened state', { readinessState: 'readonly state: string;' }, 'AgentRuntimeReadiness.state'],
    ['missing repair spec', { readinessSpec: '' }, 'AgentRuntimeReadiness.repair.spec'],
    ['missing guidance', { readinessGuidance: '' }, 'AgentRuntimeReadiness.repair.guidance'],
    ['narrowed guidance', { readinessGuidance: "readonly guidance: { readonly kind: 'command'; readonly commands: readonly string[] };" }, 'AgentRuntimeReadiness.repair.guidance'],
    ['untyped guidance', { readinessGuidance: 'readonly guidance: any;' }, 'AgentRuntimeReadiness.repair.guidance'],
    ['missing diagnostic', { readinessDiagnostic: '' }, 'AgentRuntimeReadiness.diagnostic'],
    ['required diagnostic', { readinessDiagnostic: 'readonly diagnostic: string | undefined;' }, 'AgentRuntimeReadiness.diagnostic'],
  ] as const)('rejects deficient readiness declarations: %s', async (_name, shape, capability) => {
    await setImmediate();
    const root = scratch();
    const packageRoot = fixtureCligent(root, shape);
    const result = check(packageRoot, root);
    expect(result.ok).toBe(false);
    expect(result.unproven.map(member => member.id)).toContain(capability);
    expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
  });

  it.each([
    ['missing callable', ''],
    ['non-callable export', 'export const getAgentRuntimeReadiness = {};'],
    ['aggregate verdict', "export async function getAgentRuntimeReadiness() { return { state: 'satisfied' }; }"],
    ['missing CLI verdict', "export async function getAgentRuntimeReadiness(agent) { return AGENT_RUNTIME_TARGETS[agent].filter(target => target.kind !== 'cli').map(target => ({ target, state: 'missing', repair: { spec: target.repairSpec, guidance: { kind: 'none', reason: 'restart' } }, diagnostic: 'restart required' })); }"],
    ...[
      ['missing per-runtime state', 'delete verdict.state;'],
      ['invalid per-runtime state', "verdict.state = 'ready';"],
      ['missing installation guidance', 'delete verdict.repair.guidance;'],
      ['missing refusal diagnostic', 'delete verdict.diagnostic;'],
      ['missing host installation owner', "verdict.repair.guidance = { kind: 'host', path: '/fixture/playbook' };"],
      ['missing host installation path', "verdict.repair.guidance = { kind: 'host', owner: '@sublang/playbook' };"],
    ].map(([name, mutation]) => [name, `export async function getAgentRuntimeReadiness(agent, options = {}) {
      return AGENT_RUNTIME_TARGETS[agent].filter(target => options.mode !== 'external' || target.kind !== 'cli').map(target => {
        const verdict = { target, state: 'missing', repair: { spec: target.repairSpec, guidance: { kind: 'none', reason: 'restart' } }, diagnostic: 'restart required' };
        ${mutation}
        return verdict;
      });
    }`]),
  ] as const)('rejects deficient readiness runtime: %s', async (_name, readinessRuntime) => {
    await setImmediate();
    const root = scratch();
    const result = check(fixtureCligent(root, { readinessRuntime }), root);
    expect(result.ok).toBe(false);
    expect(result.unproven.map(member => member.id)).toContain('getAgentRuntimeReadiness runtime verdicts');
  });

  it('accepts a model resolver that returns the primary model alone', () => {
    const root = scratch();
    const result = check(fixtureCligent(root, {
      defaultModelsRuntime: "export function defaultAgentModels() { return { model: 'primary' }; }",
    }), root);
    expect(result.unproven).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each([
    ['missing model resolver', { defaultModelsRuntime: '' }],
    ['no primary model', { defaultModelsRuntime: 'export function defaultAgentModels() { return {}; }' }],
    ['missing Ultracode capability', { ultracodeSupportRuntime: '' }],
    ['Claude incorrectly unsupported', { ultracodeSupportRuntime: 'export function isUltracodeSupported() { return false; }' }],
    ['Codex incorrectly supported', { ultracodeSupportRuntime: 'export function isUltracodeSupported() { return true; }' }],
    ['lost enabled Ultracode', { ultracodeConfigRuntime: 'drop-true' }],
    ['lost disabled Ultracode', { ultracodeConfigRuntime: 'drop-false' }],
  ] as const)('rejects provider model and Ultracode runtime regression: %s', (_name, shape) => {
    const root = scratch();
    const result = check(fixtureCligent(root, shape), root);
    expect(result.ok).toBe(false);
    expect(result.unproven.map(member => member.id)).toContain('provider defaults and independent Ultracode runtime semantics');
  });

  it.each([
    ...[
      ['absent', ''],
      ['required', 'readonly approvalHandler: TmuxPlayApprovalHandler;'],
      ['widened', 'readonly approvalHandler?: TmuxPlayApprovalHandler | string;'],
    ].map(([kind, declaration]) => [
      `${kind} runtime approval callback`, { runtimeApprovalHandler: declaration }, 'RunTmuxPlayOptions.approvalHandler',
    ]),
    ...[
      ['missing invocation', 'export interface TmuxPlayApprovalRequest { readonly request: ApprovalRequest; readonly turnId: number; readonly actorId: string; }'],
      ['string turn', 'export interface TmuxPlayApprovalRequest { readonly request: ApprovalRequest; readonly turnId: string; readonly actorId: string; readonly invocationId: string; }'],
      ['optional actor', 'export interface TmuxPlayApprovalRequest { readonly request: ApprovalRequest; readonly turnId: number; readonly actorId?: string; readonly invocationId: string; }'],
    ].map(([kind, declaration]) => [
      `${kind} approval identity`, { approvalEnvelope: declaration }, 'TmuxPlayApprovalRequest',
    ]),
    ...[
      ['missing signal', 'export type TmuxPlayApprovalHandler = (request: TmuxPlayApprovalRequest) => Promise<ApprovalDecision>;'],
      ['optional signal', 'export type TmuxPlayApprovalHandler = (request: TmuxPlayApprovalRequest, context: { readonly signal?: AbortSignal }) => Promise<ApprovalDecision>;'],
      ['synchronous answer', 'export type TmuxPlayApprovalHandler = (request: TmuxPlayApprovalRequest, context: { readonly signal: AbortSignal }) => ApprovalDecision;'],
      ['narrowed answer', "export type TmuxPlayApprovalHandler = (request: TmuxPlayApprovalRequest, context: { readonly signal: AbortSignal }) => Promise<'deny'>;"],
    ].map(([kind, declaration]) => [
      `${kind} approval handler`, { approvalHandler: declaration }, 'TmuxPlayApprovalHandler',
    ]),
    ['persistent approval answer', { rootApprovalDecision: "export type ApprovalDecision = 'allow_once' | 'deny' | 'allow_always';" }, 'TmuxPlayApprovalHandler'],
    ['missing native approval expiry', { rootApprovalRequest: "export interface ApprovalRequest { readonly id: string; readonly kind: 'tool'; readonly agent: import('../../index.js').AgentType; readonly sessionId: string; readonly toolUseId: string; readonly toolName: string; readonly input: Readonly<Record<string, unknown>>; readonly reason?: string; readonly details?: Readonly<Record<string, unknown>>; readonly choices: readonly ApprovalDecision[]; readonly createdAt: number; }" }, 'TmuxPlayApprovalRequest'],
    ...(['CallPlayerOptions', 'CallCaptainOptions'] as const).flatMap((owner) =>
      [
        ['absent', ''],
        ['required', 'readonly attachments: readonly Attachment[];'],
        ['mutable array', 'readonly attachments?: Attachment[];'],
        ['narrowed', 'readonly attachments?: readonly [];'],
        ['widened', 'readonly attachments?: readonly unknown[];'],
      ].map(([kind, declaration]) => [
        `${kind} ${owner} attachments`,
        { [owner === 'CallPlayerOptions' ? 'playerAttachments' : 'captainAttachments']: declaration },
        `${owner}.attachments`,
      ]),
    ),
    ...[
      ['absent', ''],
      ['required', 'readonly browser: boolean;'],
      ['narrowed', 'readonly browser?: true;'],
      ['widened', 'readonly browser?: boolean | string;'],
    ].map(([kind, declaration]) => [
      `${kind} complete browser setting`,
      { settingsBrowser: declaration },
      'AgentCallSettings.browser',
    ]),
    ...[
      ['absent', ''],
      ['required', 'readonly skills: readonly string[];'],
      ['mutable array', 'readonly skills?: string[];'],
      ['narrowed', 'readonly skills?: readonly [];'],
      ['widened', 'readonly skills?: readonly unknown[];'],
    ].map(([kind, declaration]) => [
      `${kind} complete skill setting`,
      { settingsSkills: declaration },
      'AgentCallSettings.skills',
    ]),
    ...[
      ['absent', ''],
      ['required', 'readonly nativeSkills: boolean;'],
      ['narrowed', 'readonly nativeSkills?: false;'],
      ['widened', "readonly nativeSkills?: boolean | 'off';"],
    ].map(([kind, declaration]) => [
      `${kind} complete native-skill setting`,
      { settingsNativeSkills: declaration },
      'AgentCallSettings.nativeSkills',
    ]),
    ...[
      ['absent', ''],
      ['required', 'readonly mcpServers: McpServers;'],
      ['narrowed', "readonly mcpServers?: Readonly<Record<string, Extract<McpServerConfig, { type: 'stdio' }>>>;"],
      ['widened', 'readonly mcpServers?: Readonly<Record<string, unknown>>;'],
    ].map(([kind, declaration]) => [
      `${kind} complete MCP setting`,
      { settingsMcpServers: declaration },
      'AgentCallSettings.mcpServers',
    ]),
    ...[
      ['absent path', 'export interface Attachment { readonly mimeType?: string; }'],
      ['required MIME', 'export interface Attachment { readonly path: string; readonly mimeType: string; }'],
      ['narrowed MIME', "export interface Attachment { readonly path: string; readonly mimeType?: 'image/png'; }"],
    ].map(([kind, declaration]) => [
      `${kind} public attachment shape`,
      { rootAttachment: declaration },
      'CallPlayerOptions.attachments',
    ]),
    [
      'narrowed public MCP transport',
      { rootMcpServerConfig: "export type McpServerConfig = { readonly type: 'stdio'; readonly command: string; readonly args?: readonly string[]; readonly env?: Readonly<Record<string, string>> };" },
      'AgentCallSettings.mcpServers',
    ],
    [
      'narrowed public MCP map',
      { rootMcpServers: "export type McpServers = Readonly<Record<string, Extract<McpServerConfig, { type: 'stdio' }>>>;" },
      'AgentCallSettings.mcpServers',
    ],
    ...(['CaptainRunResult', 'PlayerRunResult'] as const).flatMap((owner) =>
      [
        ['absent', ''],
        ['required', "readonly errorCode: 'SESSION_RESUME_REJECTED';"],
        ['widened', 'readonly errorCode?: string;'],
        ['narrowed', 'readonly errorCode?: never;'],
      ].map(([kind, declaration]) => [
        `${kind} ${owner} resume rejection`,
        { [owner === 'CaptainRunResult' ? 'captainErrorCode' : 'playerErrorCode']: declaration },
        `${owner}.errorCode`,
      ]),
    ),
    [
      'required Captain reply emitter',
      { emitReply: 'emitReply?: (text: string) => Promise<void>;' },
      'CaptainContext.emitReply',
    ],
    [
      'optional Captain resume token',
      { resumeToken: 'readonly resumeToken: string;' },
      'CaptainRunResult.resumeToken',
    ],
    [
      'pre-close Captain lifecycle',
      { prepareDispose: '' },
      'Captain.prepareDispose',
    ],
    [
      'synchronous pre-close Captain lifecycle',
      { prepareDispose: 'prepareDispose?(): void;' },
      'Captain.prepareDispose',
    ],
    [
      'required pre-close Captain lifecycle',
      { prepareDispose: 'prepareDispose(): Promise<void>;' },
      'Captain.prepareDispose',
    ],
    [
      'player call-option plumbing',
      { callPlayer: 'callPlayer(playerId: string, prompt: string): Promise<unknown>;' },
      'CaptainContext.callPlayer options',
    ],
    [
      'narrowed player call-option plumbing',
      {
        callPlayer:
          'callPlayer(playerId: string, prompt: string, options?: { resume?: string | false }): Promise<unknown>;',
      },
      'CaptainContext.callPlayer options',
    ],
    [
      'required player call-option plumbing',
      {
        callPlayer:
          'callPlayer(playerId: string, prompt: string, options: CallPlayerOptions | undefined): Promise<unknown>;',
      },
      'CaptainContext.callPlayer options',
    ],
    [
      'Captain call-option plumbing',
      { callCaptain: 'callCaptain(prompt: string): Promise<CaptainRunResult>;' },
      'CaptainContext.callCaptain options',
    ],
    [
      'required Captain call-option plumbing',
      {
        callCaptain:
          'callCaptain(prompt: string, options: CallCaptainOptions | undefined): Promise<CaptainRunResult>;',
      },
      'CaptainContext.callCaptain options',
    ],
    [
      'narrowed Captain call-option plumbing',
      {
        callCaptain:
          'callCaptain(prompt: string, options?: { resume?: string | false }): Promise<CaptainRunResult>;',
      },
      'CaptainContext.callCaptain options',
    ],
    [
      'player resume selection',
      { playerResume: '' },
      'CallPlayerOptions.resume',
    ],
    [
      'player fresh selection',
      { playerResume: 'readonly resume?: string;' },
      'CallPlayerOptions.resume',
    ],
    [
      'player token selection',
      { playerResume: 'readonly resume?: false;' },
      'CallPlayerOptions.resume',
    ],
    [
      'optional player resume selection',
      { playerResume: 'readonly resume: string | false;' },
      'CallPlayerOptions.resume',
    ],
    [
      'player call settings',
      { playerSettings: '' },
      'CallPlayerOptions.settings',
    ],
    [
      'optional player call settings',
      { playerSettings: 'readonly settings: AgentCallSettings;' },
      'CallPlayerOptions.settings',
    ],
    [
      'Captain resume selection',
      { captainResume: '' },
      'CallCaptainOptions.resume',
    ],
    [
      'Captain fresh selection',
      { captainResume: 'readonly resume?: string;' },
      'CallCaptainOptions.resume',
    ],
    [
      'Captain token selection',
      { captainResume: 'readonly resume?: false;' },
      'CallCaptainOptions.resume',
    ],
    [
      'optional Captain resume selection',
      { captainResume: 'readonly resume: string | false;' },
      'CallCaptainOptions.resume',
    ],
    [
      'Captain tool allowlist',
      { captainAllowedTools: '' },
      'CallCaptainOptions.allowedTools',
    ],
    [
      'optional Captain tool allowlist',
      { captainAllowedTools: 'readonly allowedTools: readonly string[];' },
      'CallCaptainOptions.allowedTools',
    ],
    [
      'narrowed Captain tool allowlist',
      { captainAllowedTools: 'readonly allowedTools?: string;' },
      'CallCaptainOptions.allowedTools',
    ],
    [
      'Captain call settings',
      { captainSettings: '' },
      'CallCaptainOptions.settings',
    ],
    [
      'optional Captain call settings',
      { captainSettings: 'readonly settings: AgentCallSettings;' },
      'CallCaptainOptions.settings',
    ],
    [
      'required model',
      { settingsModel: '' },
      'AgentCallSettings.model',
    ],
    [
      'narrowed model value domain',
      {
        settingsModel:
          "readonly model: TuningSelection<'only-this-model'>;",
      },
      'AgentCallSettings.model',
    ],
    [
      'required effort',
      { settingsEffort: '' },
      'AgentCallSettings.effort',
    ],
    [
      'narrowed effort value domain',
      { settingsEffort: "readonly effort: TuningSelection<'low' | 'high'>;" },
      'AgentCallSettings.effort',
    ],
    [
      'narrowed root effort value domain',
      { rootEffort: "export type Effort = 'low' | 'high';" },
      'AgentCallSettings.effort',
    ],
    [
      'independent Ultracode setting',
      { settingsUltracode: '' },
      'AgentCallSettings.ultracode',
    ],
    [
      'independent Ultracode boolean domain',
      { settingsUltracode: 'readonly ultracode?: true;' },
      'AgentCallSettings.ultracode',
    ],
    [
      'fast-mode setting',
      { settingsFastMode: '' },
      'AgentCallSettings.fastMode',
    ],
    [
      'optional fast-mode setting',
      { settingsFastMode: 'readonly fastMode: boolean;' },
      'AgentCallSettings.fastMode',
    ],
    [
      'complete fast-mode boolean domain',
      { settingsFastMode: 'readonly fastMode?: true;' },
      'AgentCallSettings.fastMode',
    ],
    [
      'subagent-model setting',
      { settingsSubagentModel: '' },
      'AgentCallSettings.subagentModel',
    ],
    [
      'optional subagent-model setting',
      { settingsSubagentModel: 'readonly subagentModel: string;' },
      'AgentCallSettings.subagentModel',
    ],
    [
      'complete subagent-model string domain',
      { settingsSubagentModel: "readonly subagentModel?: 'haiku';" },
      'AgentCallSettings.subagentModel',
    ],
    [
      'subagent-effort setting',
      { settingsSubagentEffort: '' },
      'AgentCallSettings.subagentEffort',
    ],
    [
      'optional subagent-effort setting',
      { settingsSubagentEffort: 'readonly subagentEffort: Effort;' },
      'AgentCallSettings.subagentEffort',
    ],
    [
      'complete subagent-effort domain',
      { settingsSubagentEffort: "readonly subagentEffort?: 'high';" },
      'AgentCallSettings.subagentEffort',
    ],
    [
      'narrowed root permission value domain',
      {
        rootPermissionPolicy:
          "export interface PermissionPolicy { mode?: 'auto'; }",
        settingsPermissions:
          "readonly permissions?: { mode?: 'auto' };",
      },
      'AgentCallSettings.permissions',
    ],
    [
      'instruction replacement',
      { settingsInstruction: '' },
      'AgentCallSettings.instruction',
    ],
    [
      'optional instruction replacement',
      { settingsInstruction: 'readonly instruction: string;' },
      'AgentCallSettings.instruction',
    ],
    [
      'permission replacement',
      { settingsPermissions: '' },
      'AgentCallSettings.permissions',
    ],
    [
      'optional permission replacement',
      { settingsPermissions: 'readonly permissions: PermissionPolicy;' },
      'AgentCallSettings.permissions',
    ],
    [
      'narrowed permission replacement',
      { settingsPermissions: "readonly permissions?: { mode?: 'auto' };" },
      'AgentCallSettings.permissions',
    ],
    [
      'model provider-default tuning',
      {
        settingsModel:
          "readonly model: { readonly kind: 'value'; readonly value: string };",
      },
      'AgentCallSettings.model',
    ],
    [
      'model concrete-value tuning',
      {
        settingsModel:
          "readonly model: { readonly kind: 'provider-default' };",
      },
      'AgentCallSettings.model',
    ],
    [
      'effort provider-default tuning',
      {
        settingsEffort:
          "readonly effort: { readonly kind: 'value'; readonly value: 'low' | 'high' };",
      },
      'AgentCallSettings.effort',
    ],
    [
      'effort concrete-value tuning',
      {
        settingsEffort:
          "readonly effort: { readonly kind: 'provider-default' };",
      },
      'AgentCallSettings.effort',
    ],
    [
      'typed settings error',
      { settingsError: '' },
      'AgentCallSettingsError',
    ],
    [
      'settings-error predicate',
      { settingsPredicate: '' },
      'isAgentCallSettingsError',
    ],
    [
      'fast-mode capability assertion',
      { fastModeAssertion: '' },
      'assertFastModeSupported',
    ],
    [
      'narrowed fast-mode capability assertion',
      {
        fastModeAssertion:
          "export declare function assertFastModeSupported(agent: 'claude-code', path?: string): void;",
      },
      'assertFastModeSupported',
    ],
    [
      'fast-mode runtime capability assertion',
      { fastModeAssertionRuntime: false },
      'assertFastModeSupported runtime semantics',
    ],
    [
      'fast-mode runtime capability semantics',
      { fastModeAssertionSemantics: false },
      'assertFastModeSupported runtime semantics',
    ],
    [
      'subagent-model capability assertion',
      { subagentModelAssertion: '' },
      'assertSubagentModelSupported',
    ],
    [
      'narrowed subagent-model capability assertion',
      {
        subagentModelAssertion:
          "export declare function assertSubagentModelSupported(agent: 'claude-code', path?: string): void;",
      },
      'assertSubagentModelSupported',
    ],
    [
      'subagent-model runtime capability assertion',
      { subagentModelAssertionRuntime: false },
      'assertSubagentModelSupported runtime semantics',
    ],
    [
      'subagent-model runtime capability semantics',
      { subagentModelAssertionSemantics: false },
      'assertSubagentModelSupported runtime semantics',
    ],
    [
      'native-skill support lookup',
      { nativeSkillLookup: '' },
      'getNativeSkillSupport',
    ],
    [
      'optional native-skill support',
      {
        nativeSkillLookup:
          'export declare function getNativeSkillSupport(agent: string): { readonly disableSupported: boolean };',
      },
      'getNativeSkillSupport',
    ],
    [
      'boolean native-skill support flag',
      {
        nativeSkillLookup:
          'export declare function getNativeSkillSupport(agent: string): { readonly disableSupported: boolean | string } | undefined;',
      },
      'getNativeSkillSupport',
    ],
    [
      'native-skill support runtime lookup',
      { nativeSkillLookupRuntime: false },
      'getNativeSkillSupport runtime semantics',
    ],
    [
      'native-skill support claude alias',
      { nativeSkillLookupSemantics: false },
      'getNativeSkillSupport runtime semantics',
    ],
    [
      'managed launch declaration',
      { launchManagedSignature: '' },
      'launchManagedTmuxPlay signature',
    ],
    [
      'managed launch signature',
      {
        launchManagedSignature:
          'export declare function launchManagedTmuxPlay(): Promise<PreparedManagedTmuxPlayLaunch>;',
      },
      'launchManagedTmuxPlay signature',
    ],
    [
      'managed launch work-directory ownership',
      { launchWorkDirOwnership: '' },
      'ManagedTmuxPlayLaunchContext.workDirOwnedByLauncher',
    ],
    [
      'required managed launch work-directory ownership',
      {
        launchWorkDirOwnership:
          'readonly workDirOwnedByLauncher?: boolean;',
      },
      'ManagedTmuxPlayLaunchContext.workDirOwnedByLauncher',
    ],
    [
      'complete managed launch work-directory ownership',
      {
        launchWorkDirOwnership:
          'readonly workDirOwnedByLauncher: true;',
      },
      'ManagedTmuxPlayLaunchContext.workDirOwnedByLauncher',
    ],
    [
      'managed session declaration',
      { runManagedSignature: '' },
      'runManagedTmuxPlaySession signature',
    ],
    [
      'managed session signature',
      {
        runManagedSignature:
          'export declare function runManagedTmuxPlaySession(): Promise<void>;',
      },
      'runManagedTmuxPlaySession signature',
    ],
    [
      'managed runner work-directory ownership',
      { sessionWorkDirOwnership: '' },
      'ManagedTmuxPlaySessionOptions.workDirOwnedByLauncher',
    ],
    [
      'required managed runner work-directory ownership',
      {
        sessionWorkDirOwnership:
          'readonly workDirOwnedByLauncher?: boolean;',
      },
      'ManagedTmuxPlaySessionOptions.workDirOwnedByLauncher',
    ],
    [
      'complete managed runner work-directory ownership',
      {
        sessionWorkDirOwnership:
          'readonly workDirOwnedByLauncher: true;',
      },
      'ManagedTmuxPlaySessionOptions.workDirOwnedByLauncher',
    ],
    [
      'managed launch runtime export',
      { launchManagedRuntime: false },
      'launchManagedTmuxPlay runtime export',
    ],
    [
      'managed session runtime export',
      { runManagedRuntime: false },
      'runManagedTmuxPlaySession runtime export',
    ],
    [
      'activation signal',
      { attachSignal: '' },
      'ManagedTmuxPlayAttachOptions.signal',
    ],
    [
      'optional activation signal',
      { attachSignal: 'readonly signal: AbortSignal;' },
      'ManagedTmuxPlayAttachOptions.signal',
    ],
    [
      'native-client hand-off',
      { attachCallback: '' },
      'ManagedTmuxPlayAttachOptions.beforeNativeAttach',
    ],
    [
      'optional native-client hand-off',
      { attachCallback: 'readonly beforeNativeAttach: () => void;' },
      'ManagedTmuxPlayAttachOptions.beforeNativeAttach',
    ],
    [
      'asynchronous native-client hand-off',
      { attachCallback: 'readonly beforeNativeAttach?: () => void | Promise<void>;' },
      'ManagedTmuxPlayAttachOptions.beforeNativeAttach',
    ],
    [
      'managed attach options parameter',
      { attachSignature: 'attach(): Promise<void>;' },
      'PreparedManagedTmuxPlayLaunch.attach options',
    ],
    [
      'required managed attach options parameter',
      {
        attachSignature:
          'attach(options: ManagedTmuxPlayAttachOptions | undefined): Promise<void>;',
      },
      'PreparedManagedTmuxPlayLaunch.attach options',
    ],
    [
      'narrowed managed attach options parameter',
      {
        attachSignature:
          'attach(options?: { readonly signal?: AbortSignal }): Promise<void>;',
      },
      'PreparedManagedTmuxPlayLaunch.attach options',
    ],
    [
      'segmented player grammar',
      { segmentedPlayerIds: false },
      'loadTmuxPlayConfig segmented player id',
    ],
    [
      'empty-roster config normalization',
      { emptyRosterConfig: false },
      'loadTmuxPlayConfig empty player roster',
    ],
    [
      'empty-roster runtime initialization',
      { emptyRosterRuntime: false },
      'createTmuxPlayRuntime empty player roster',
    ],
  ] as const)(
    'fails when the fixture loses %s',
    async (_name, shape, expectedCapability) => {
      // Each compiler probe is synchronous; yield between rows so the larger
      // matrix cannot starve Vitest's worker RPC acknowledgements.
      await setImmediate();
      const root = scratch();
      const packageRoot = fixtureCligent(root, shape);
      const result = check(packageRoot, root);

      expect(result.ok).toBe(false);
      expect(result.unproven.map((item) => item.id)).toContain(
        expectedCapability,
      );
      expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
    },
  );

  it('fails when CaptainContext.emitReply is absent, where a name scan passes', () => {
    const root = scratch();
    const packageRoot = fixtureCligent(root, { emitReply: '' });
    const result = check(packageRoot, root);

    expect(result.ok).toBe(false);
    expect(result.unproven.map((member) => member.id)).toEqual([
      'CaptainContext.emitReply',
    ]);
    expect(result.unproven[0]?.diagnostics.join('\n')).toContain(
      "Property 'emitReply' does not exist on type 'CaptainContext'",
    );
    expect(result.proven).toContain('CaptainRunResult.resumeToken');
    expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
  });

  it('fails when CaptainRunResult.resumeToken is absent, where a name scan passes', () => {
    const root = scratch();
    const packageRoot = fixtureCligent(root, { resumeToken: '' });
    const result = check(packageRoot, root);

    expect(result.ok).toBe(false);
    expect(result.unproven.map((member) => member.id)).toEqual([
      'CaptainRunResult.resumeToken',
    ]);
    expect(result.unproven[0]?.diagnostics.join('\n')).toContain(
      "Property 'resumeToken' does not exist on type 'CaptainRunResult'",
    );
    expect(result.proven).toContain('CaptainContext.emitReply');
    expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
  });

  it('fails when a member survives under a shape the shell cannot call', () => {
    const root = scratch();
    // Kept, spelled the same, on the right interface — and unusable: the
    // shell awaits every `emitReply`, and a token that is not a string is not
    // a resume token. A member check that stopped at presence would pass this.
    const packageRoot = fixtureCligent(root, {
      emitReply: 'emitReply(text: string): void;',
      resumeToken: 'readonly resumeToken?: number;',
    });
    const result = check(packageRoot, root);

    expect(result.ok).toBe(false);
    expect(result.unproven.map((member) => member.id)).toEqual(
      expect.arrayContaining([
        'CaptainContext.emitReply',
        'CaptainRunResult.resumeToken',
      ]),
    );
    expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
  });

  it('fails when the public specifier no longer resolves', () => {
    const root = scratch();
    const packageRoot = fixtureCligent(root);
    // The members are all still there; only the `exports` entry the shell
    // imports through is gone. A deep-path check would not notice.
    const manifest = join(packageRoot, 'package.json');
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
      exports: Record<string, unknown>;
    };
    delete parsed.exports['./tmux-play'];
    writeFileSync(manifest, `${JSON.stringify(parsed, undefined, 2)}\n`);
    const result = check(packageRoot, root);

    expect(result.ok).toBe(false);
    expect(result.unproven.map((member) => member.id)).toEqual(
      expect.arrayContaining([
        'CaptainContext.emitReply',
        'CaptainRunResult.resumeToken',
        'loadTmuxPlayConfig segmented player id',
        'loadTmuxPlayConfig empty player roster',
        'createTmuxPlayRuntime empty player roster',
      ]),
    );
    expect(naiveDeclarationScanIsGreen(packageRoot)).toBe(true);
  });
});
