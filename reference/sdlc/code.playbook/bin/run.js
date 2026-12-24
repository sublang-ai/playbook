// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// PBCLI-18/20 (DR-031): `playbook run [input]` is the non-interactive
// presentation of the same configured Captain session that `playbook` hosts
// in tmux. The core below uses cligent's ordinary tmux-play runtime without a
// presenter; it does not construct a registry runtime or PlaybookPorts itself.

import { randomUUID } from "node:crypto";
import { mergeDeliveryRecords } from "../../../../src/delivery-milestone.js";
import { restoredCheckpoint } from "../../../../src/recovery-checkpoint.js";
import { projectDelivery } from "../ledger-facts.js";
import { workerReportExcerpt, workerRecoveryReportBlock } from "../worker-evidence.js";
import { createSessionMediaProjector } from "./session-media.js";
import { attachRetainedHints, attachSessionHints, validateSessionContext } from "./portable-codec.js";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  assertFastModeSupported,
  assertSubagentModelSupported,
  discoverAgentModels,
} from "@sublang/cligent";
import { ultracodeForCall } from "../ultracode.js";
import { parseRegisteredCommand } from "../registered-command.js";
import { createTmuxPlayRuntime } from "@sublang/cligent/tmux-play";
import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
  isPlaybookEffectLedgerMonotonicExtension,
} from "../../../../src/xstate-runtime.js";
import {
  assertPlaybookCaptainShellSnapshot,
  createPlaybookCaptainShell,
  projectUnresolvedEffects,
} from "../playbook-captain.js";
import { runtimeFailureLines } from "./adapter-sdk.js";
import {
  checkReadiness,
  invalidRegistryEntryReason,
  loadLaunchPlan,
  loadSelectedLaunchPlanDataOnly,
  parseModuleFlagValue,
  projectHostAgent,
  resolveLaunchSessionsDir,
  relocateLegacyUserConfig,
  resolveFormerUserConfigPaths,
  resolveUserConfigPath,
  scopedPlayerIds,
  snapshotRegistryEntry,
  suppliedModulesFromFlags,
} from "./launch-config.js";
import { prepareConfiguredRegistries } from "./provision.js";
import {
  createReplayRecordObserver,
  replayIncompleteMessage,
} from "./replay-observer.js";
import {
  createRepositoryEffectCapabilities,
  refreshRepositoryEffectCapabilities,
  recoverIncompleteRepositoryEffects,
} from "./repository-effects.js";
import {
  assertCaptainSessionExecutionCompatible,
  assertCaptainSessionsDirectoryUsable,
  createCaptainSessionStore,
  isUncertainTurnDiscardable,
  projectCaptainSessionStructure,
  SESSION_ID_PATTERN,
  validateCaptainSessionExecutionProjection,
  validateCaptainSessionRecord,
} from "./session-store.js";

const EXIT = { ok: 0, argument: 1, turn: 2 };
// playbook-cli-121: how a settled turn exits under `--require-success`.
const RESULT_EXIT = { succeeded: 0, waiting: 3, 'not-succeeded': 4 };
const UUID_PATTERN = SESSION_ID_PATTERN;
const HEADLESS_REPLAY_CHANNELS = new WeakMap();
class HeadlessHostSetupError extends Error {
  constructor(cause) {
    super(message(cause));
    this.name = "HeadlessHostSetupError";
    this.cause = cause;
  }
}
const RETIRED_FLAGS = new Set([
  "--player",
  "--captain",
  "--option",
  "--cwd",
  "--last",
  "--config",
]);

export async function runPlaybookRun(options = {}) {
  const argv = [...(options.argv ?? [])];
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  let args;
  try {
    args = parseRunArgs(argv);
  } catch (error) {
    await writeStream(stderr, `playbook run: ${message(error)}\n`);
    return { code: EXIT.argument };
  }
  if (args.help) {
    const env = options.env ?? process.env;
    const home =
      options.homeDir ??
      (typeof env.HOME === "string" && env.HOME.trim().length > 0
        ? env.HOME
        : homedir());
    const userConfigPath =
      options.userConfigPath ?? resolveUserConfigPath(env, home);
    // PBCLI-17: help resolves the path but writes nothing, so it neither
    // seeds nor relocates.
    await writeStream(stdout, runHelpText(userConfigPath));
    return { code: EXIT.ok };
  }

  const env = options.env ?? process.env;
  const home =
    options.homeDir ??
    (typeof env.HOME === "string" && env.HOME.trim().length > 0
      ? env.HOME
      : homedir());
  const recovering = args.retryUncertain || args.discardUncertain;
  const continuing = args.continue || args.sessionId !== undefined;
  let input = args.input;
  // PBCLI-94 (DR-083): a relative supplied module resolves against the
  // invocation's working directory before the loader sees it.
  const modules = suppliedModulesFromFlags(
    args.modulePairs,
    options.cwd ?? process.cwd(),
  );

  // PBCLI-18/40: a fresh piped producer is drained before config,
  // preparation, import, or readiness. Continuations first inspect the
  // selected record so an uncertain turn never blocks waiting for input;
  // explicit recovery never reads input at all.
  if (!continuing && !recovering) {
    const resolvedInput = await resolveBossInput(input, options, stderr);
    if (!resolvedInput.ok) return { code: EXIT.argument };
    input = resolvedInput.input;
  }

  const userConfigPath =
    options.userConfigPath ?? resolveUserConfigPath(env, home);
  // DR-043/DR-064: move a config left at a former location to the canonical
  // path before any read, seed, or plan work observes its absence. The nearer
  // former location goes first, and the one that moves ends the walk.
  if (options.userConfigPath === undefined) {
    try {
      for (const formerPath of resolveFormerUserConfigPaths(env, home)) {
        const moved = relocateLegacyUserConfig(
          userConfigPath,
          formerPath,
          (line) => stderr.write(line),
        );
        if (moved) break;
      }
    } catch (error) {
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      return { code: EXIT.argument };
    }
  }
  const bootstrapConfigNotices = [];
  let resolvedSessionsDir;
  if (options.sessionStore === undefined) {
    try {
      resolvedSessionsDir = resolveLaunchSessionsDir({
        userConfigPath,
        overlayPaths: args.withPaths,
        env,
        homeDir: home,
        ...(options.sessionsDir !== undefined
          ? { sessionsDir: options.sessionsDir }
          : {}),
        preparePrimary: !continuing,
        onNotice: (line) => bootstrapConfigNotices.push(line),
      });
      await assertCaptainSessionsDirectoryUsable(resolvedSessionsDir);
    } catch (error) {
      for (const line of bootstrapConfigNotices) {
        await writeStream(stderr, line);
      }
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      return { code: EXIT.argument };
    }
  }

  let store;
  try {
    store =
      options.sessionStore ??
      createCaptainSessionStore({
        env,
        homeDir: home,
        sessionsDir: resolvedSessionsDir,
        ...(options.now ? { now: options.now } : {}),
        ...(options.createSessionTempId
          ? { createTempId: options.createSessionTempId }
          : {}),
      });
  } catch (error) {
    await writeStream(stderr, `playbook run: ${message(error)}\n`);
    return { code: EXIT.argument };
  }

  let priorRecord;
  let lease;
  let sessionId;
  let config;
  let cwd;
  let restoreSnapshot;
  let replayChannel;
  const loadModule = memoizedModuleLoader(
    options.loadModule ?? ((specifier) => import(specifier)),
  );
  const prepareRegistryModule = registryPreparer(args, options, stderr);

  if (continuing) {
    try {
      if (args.sessionId === undefined) {
        const invokingCwd = resolve(options.cwd ?? process.cwd());
        const selected = validateCaptainSessionRecord(
          await awaitWithAbort(
            store.latest({
              preferredCwd: invokingCwd,
              onLegacyRecord: (record) =>
                reportSkippedCaptainSession(
                  stderr,
                  "playbook run",
                  "legacy",
                  record,
                ),
            }),
            options.signal,
          ),
        );
        if (selected.cwd !== invokingCwd) {
          await writeStream(
            stderr,
            `playbook run: no same-directory Captain session exists for invoking working directory ${JSON.stringify(invokingCwd)}; selecting globally newest Captain session ${JSON.stringify(selected.sessionId)} with stored working directory ${JSON.stringify(selected.cwd)}\n`,
          );
        }
        sessionId = selected.sessionId;
      } else {
        sessionId = args.sessionId;
      }
      throwIfAborted(options.signal);
      lease = await store.acquire(sessionId);
      if (!args.discardUncertain) await lease.assertContinuable();
      else if ((await lease.readManifest()).schemaVersion !== 7) throw new Error(`unsupported session schema ${(await lease.readManifest()).schemaVersion}`);
      replayChannel = createHeadlessReplayChannel({
        lease,
        sessionId,
        stderr,
      });
      await reportHeadlessReplay(replayChannel);
      throwIfAborted(options.signal);
      const authoritative =
        typeof lease.recoverUnresolvedEffectAbandonment === "function"
          ? await lease.recoverUnresolvedEffectAbandonment()
          : await lease.read();
      throwIfAborted(options.signal);
      if (authoritative === undefined) {
        throw new Error(
          `Captain session ${JSON.stringify(sessionId)} does not exist`,
        );
      }
      priorRecord = validateCaptainSessionRecord(authoritative);
      assertLogicalSessionIdDistinct(priorRecord);
    } catch (error) {
      const releaseError = await releaseLease(lease);
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    }

    if (priorRecord.state === "uncertain") {
      if (args.discardUncertain) {
        try {
          throwIfAborted(options.signal);
          const record = await lease.discard({
            attemptId: priorRecord.uncertain.attemptId,
          });
          throwIfAborted(options.signal);
          const releaseError = await releaseLease(lease);
          lease = undefined;
          if (releaseError !== undefined) throw releaseError;
          await writeStream(
            stderr,
            `playbook run: discarded uncertain turn for Captain session ${JSON.stringify(sessionId)}\n`,
          );
          return { code: EXIT.ok, sessionId, record };
        } catch (error) {
          const releaseError = await releaseLease(lease);
          await writeStream(
            stderr,
            `playbook run: cannot discard uncertain Captain turn: ${message(error)}\n`,
          );
          if (releaseError !== undefined) {
            await writeStream(
              stderr,
              `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
            );
          }
          return { code: EXIT.turn };
        }
      }
      if (!args.retryUncertain) {
        const releaseError = await releaseLease(lease);
        lease = undefined;
        await reportUncertainSession(stderr, sessionId, !isUncertainTurnDiscardable(priorRecord));
        if (releaseError !== undefined) {
          await writeStream(
            stderr,
            `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
          );
          return { code: EXIT.turn };
        }
        return { code: EXIT.argument };
      }
      input = priorRecord.uncertain.input;
    } else if (recovering) {
      const releaseError = await releaseLease(lease);
      lease = undefined;
      await writeStream(
        stderr,
        `playbook run: Captain session ${JSON.stringify(sessionId)} has no uncertain turn to recover\n`,
      );
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    } else {
      const resolvedInput = await resolveBossInput(input, options, stderr);
      if (!resolvedInput.ok) {
        const releaseError = await releaseLease(lease);
        if (releaseError !== undefined) {
          await writeStream(
            stderr,
            `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
          );
          return { code: EXIT.turn };
        }
        return { code: EXIT.argument };
      }
      input = resolvedInput.input;
    }

    cwd = priorRecord.cwd;
    restoreSnapshot = priorRecord.snapshot;
  }

  if (!continuing || !args.retryUncertain) {
    let plan;
    const configNotices = [...bootstrapConfigNotices];
    try {
      throwIfAborted(options.signal);
      plan = continuing
        ? await loadSelectedLaunchPlanDataOnly({
            userConfigPath,
            overlayPaths: args.withPaths,
            modules,
            structuralProjection: priorRecord.structuralProjection,
            onNotice: (line) => configNotices.push(line),
            env,
            homeDir: home,
          })
        : await loadLaunchPlan({
            userConfigPath,
            overlayPaths: args.withPaths,
            modules,
            env,
            homeDir: home,
            loadModule,
            prepareRegistryModule,
            onNotice: (line) => configNotices.push(line),
          });
      throwIfAborted(options.signal);
    } catch (error) {
      for (const line of configNotices) await writeStream(stderr, line);
      const releaseError = await releaseLease(lease);
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    }
    for (const line of configNotices) await writeStream(stderr, line);

    try {
      const current = executionConfigFromPlan(continuing ? plan : selectWorkflowExecution(plan, input));
      if (continuing) {
        config = await validateFrozenExecutionConfig(
          priorRecord.structuralProjection,
          current,
          { loadModule, prepareRegistryModule },
        );
      } else {
        sessionId = (options.createLogicalSessionId ?? randomUUID)();
        if (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId)) {
          throw new Error(
            `logical session id generator returned a non-UUID value: ${JSON.stringify(sessionId)}`,
          );
        }
        config = current;
        cwd = resolve(options.cwd ?? process.cwd());
      }
    } catch (error) {
      const releaseError = await releaseLease(lease);
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    }
  } else {
    try {
      throwIfAborted(options.signal);
      config = await validateFrozenExecutionConfig(
        priorRecord.structuralProjection,
        priorRecord.uncertain.attemptedExecutionProjection,
        { loadModule, prepareRegistryModule },
      );
      throwIfAborted(options.signal);
    } catch (error) {
      const releaseError = await releaseLease(lease);
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    }
  }

  const adapters = adaptersFromExecutionConfig(config);
  const readiness = checkReadiness(adapters, env, home);
  let runtimeFailures;
  try {
    runtimeFailures = await awaitWithAbort(
      runtimeFailureLines(adapters, {
        getAgentRuntimeReadiness: options.getAgentRuntimeReadiness,
        ephemeralNpx: options.ephemeralNpx,
        invocation: replayInvocation(argv, args, input),
      }),
      options.signal,
    );
  } catch (error) {
    const releaseError = await releaseLease(lease);
    await writeStream(
      stderr,
      `playbook run: adapter readiness failed: ${message(error)}\n`,
    );
    if (releaseError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
      );
      return { code: EXIT.turn };
    }
    return { code: EXIT.argument };
  }
  for (const adapter of readiness.unknownAdapters) {
    await writeStream(
      stderr,
      `playbook run: warning: no credential check for adapter "${adapter}"\n`,
    );
  }
  if (readiness.failingAdapters.length > 0 || runtimeFailures.length > 0) {
    if (runtimeFailures.length > 0) {
      await writeStream(stderr, `playbook run: ${runtimeFailures.join("\n")}\n`);
    }
    if (readiness.failingAdapters.length > 0) {
      await writeStream(
        stderr,
        `playbook run: adapters not ready: ${readiness.failingAdapters.join(", ")}\n`,
      );
    }
    const releaseError = await releaseLease(lease);
    if (releaseError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
      );
      return { code: EXIT.turn };
    }
    return { code: EXIT.argument };
  }

  if (lease === undefined) {
    try {
      throwIfAborted(options.signal);
      lease = await store.acquire(sessionId);
      replayChannel = createHeadlessReplayChannel({
        lease,
        sessionId,
        stderr,
      });
      await reportHeadlessReplay(replayChannel);
      throwIfAborted(options.signal);
    } catch (error) {
      const releaseError = await releaseLease(lease);
      await writeStream(stderr, `playbook run: ${message(error)}\n`);
      if (releaseError !== undefined) {
        await writeStream(
          stderr,
          `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
        );
        return { code: EXIT.turn };
      }
      return { code: EXIT.argument };
    }
  }

  let attemptId;
  try {
    attemptId = createAttemptId(options);
  } catch (error) {
    const releaseError = await releaseLease(lease);
    await writeStream(stderr, `playbook run: ${message(error)}\n`);
    if (releaseError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
      );
      return { code: EXIT.turn };
    }
    return { code: EXIT.argument };
  }

  let settled;
  let freshLaunchRecord;
  try {
    settled = await driveHeadlessCaptainTurn({
      config,
      input,
      sessionId,
      cwd,
      sessionLease: lease,
      replayObserver: replayChannel?.observer,
      loadModule,
      stderr,
      verbose: args.verbose,
      ...(options.adapterImports
        ? { adapterImports: options.adapterImports }
        : {}),
      ...(options.createCaptainRuntime
        ? { createCaptainRuntime: options.createCaptainRuntime }
        : {}),
      ...(options.createCaptainSessionId
        ? { createCaptainSessionId: options.createCaptainSessionId }
        : {}),
      ...(options.createHostRuntime
        ? { createHostRuntime: options.createHostRuntime }
        : {}),
      ...(options.createEffectLedgerWriteAhead
        ? {
            createEffectLedgerWriteAhead: options.createEffectLedgerWriteAhead,
          }
        : {}),
      ...(restoreSnapshot !== undefined ? { restoreSnapshot } : {}),
      ...(args.retryUncertain ? { reconcileUncertainTurnReplay: true } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      beforeBossTurn: async (
        baselineSnapshot,
        shell,
        reconcileRepositoryEffects,
      ) => {
        throwIfAborted(options.signal);
        const installForLaunch =
          options.installRetainedGenerationsForLaunch ??
          installRetainedGenerationsForLaunch;
        await installForLaunch({
          lease,
          shell,
          ...(priorRecord === undefined
            ? {
                freshBoundary: {
                  cwd,
                  structuralProjection: projectCaptainSessionStructure(config),
                  executionProjection: config,
                  snapshot: baselineSnapshot,
                },
                onFreshRecord(record) {
                  freshLaunchRecord = record;
                },
                onLegacyRecord: (record) =>
                  reportSkippedCaptainSession(
                    stderr,
                    "playbook run",
                    "legacy",
                    record,
                  ),
                onInvalidRecord: (record) =>
                  reportSkippedCaptainSession(
                    stderr,
                    "playbook run",
                    "invalid",
                    record,
                  ),
              }
            : {}),
          retainedGenerations: priorRecord?.retainedGenerations ?? {},
          reconcileRepositoryEffects,
        });
        throwIfAborted(options.signal);
        return args.retryUncertain
          ? lease.beginRetry({
              expectedAttemptId: priorRecord.uncertain.attemptId,
              nextAttemptId: attemptId,
            })
          : lease.beginTurn({
              input,
              attemptId,
              attemptedExecutionProjection: config,
            });
      },
      assertBeforeBossTurn: () => lease.assertOwner(),
    });
    await reportHeadlessReplay(replayChannel);
  } catch (error) {
    await reportHeadlessReplay(replayChannel);
    const cleanupIncomplete = isCaptainSessionHostCleanupIncomplete(error);
    let abandonmentError;
    if (
      !cleanupIncomplete &&
      freshLaunchRecord !== undefined &&
      Object.keys(freshLaunchRecord.retainedGenerations ?? {}).length === 0
    ) {
      try {
        await lease.abandonFreshSettled({ expected: freshLaunchRecord });
      } catch (cause) {
        abandonmentError = cause;
      }
    }
    const releaseError = cleanupIncomplete
      ? undefined
      : await releaseLease(lease);
    await writeStream(stderr, `playbook run: ${message(error)}\n`);
    if (cleanupIncomplete) {
      await writeStream(
        stderr,
        "playbook run: writer lease retained until process exit because host cleanup was incomplete\n",
      );
    }
    if (releaseError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
      );
    }
    if (abandonmentError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot retract unused fresh Captain session: ${message(abandonmentError)}\n`,
      );
    }
    return {
      code:
        error instanceof HeadlessHostSetupError &&
        abandonmentError === undefined &&
        releaseError === undefined
          ? EXIT.argument
          : EXIT.turn,
    };
  }

  let durableRecord;
  try {
    throwIfAborted(options.signal);
    durableRecord = settled.deliveredRecord ?? await lease.settle({
      attemptId: settled.uncertainRecord.uncertain.attemptId,
      snapshot: settled.snapshot,
      unresolvedEffects: settled.unresolvedEffects,
      retentionUpdates: settled.retentionUpdates,
    });
    await reportHeadlessReplay(replayChannel);
  } catch (error) {
    await reportHeadlessReplay(replayChannel);
    let cleanupError;
    try {
      await settled.dispose();
    } catch (cause) {
      cleanupError = cause;
    }
    await writeStream(
      stderr,
      `playbook run: cannot persist Captain session: ${message(error)}\n`,
    );
    if (cleanupError !== undefined) {
      const cleanupFailure = new CaptainSessionHostCleanupError(
        [error, cleanupError],
        `Captain session settlement failed (${message(error)}) and host cleanup also failed: ${message(cleanupError)}`,
      );
      await writeStream(stderr, `playbook run: ${message(cleanupFailure)}\n`);
      await writeStream(
        stderr,
        "playbook run: writer lease retained until process exit because host cleanup was incomplete\n",
      );
      return { code: EXIT.turn };
    }
    const releaseError = await releaseLease(lease);
    if (releaseError !== undefined) {
      await writeStream(
        stderr,
        `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
      );
    }
    return { code: EXIT.turn };
  }

  const releaseError = await releaseLease(lease);
  lease = undefined;
  if (releaseError !== undefined) {
    await writeStream(
      stderr,
      `playbook run: cannot release Captain session lease: ${message(releaseError)}\n`,
    );
    return { code: EXIT.turn };
  }
  if (options.signal?.aborted) {
    await writeStream(
      stderr,
      "playbook run: Captain turn was interrupted; reply withheld\n",
    );
    return { code: EXIT.turn, sessionId, record: durableRecord };
  }

  // playbook-cli-121: the shell alone establishes the result; a shell that
  // gave none has established no success.
  const result = args.requireSuccess
    ? settled.result ?? 'not-succeeded'
    : undefined;

  // Durable hand-off transfers semantic ownership to the logical session.
  // Process exit owns ephemeral transport teardown; semantic disposal here
  // would end the session that `--continue` must restore.
  try {
    await presentHeadlessCaptainTurn(settled, {
      stdout,
      json: args.json,
      result,
    });
  } catch (error) {
    await writeStream(
      stderr,
      `playbook run: cannot write Captain reply: ${message(error)}\n`,
    );
    return { code: EXIT.turn };
  }
  return {
    code: result === undefined ? EXIT.ok : RESULT_EXIT[result],
    sessionId,
    reply: settled.reply,
    ...(result === undefined ? {} : { result }),
    snapshot: settled.snapshot,
    config: settled.config,
    cwd: settled.cwd,
    record: durableRecord,
  };
}

// PBCLI-20: run exactly one Boss boundary and capture its one accepted reply
// plus the complete shell snapshot. No stdout presentation occurs here.
export async function driveHeadlessCaptainTurn({
  config,
  input,
  sessionId,
  cwd,
  sessionLease,
  replayObserver,
  loadModule,
  stderr,
  verbose = false,
  adapterImports,
  createCaptainRuntime,
  createCaptainSessionId,
  createHostRuntime = createTmuxPlayRuntime,
  createEffectLedgerWriteAhead,
  restoreSnapshot,
  reconcileUncertainTurnReplay = false,
  beforeBossTurn,
  assertBeforeBossTurn,
  signal,
}) {
  const replies = [];
  let shell;
  let host;
  let createdHost;
  let baselineSnapshot;
  let uncertainRecord;
  try {
    try {
      const created = createdHost = await createCaptainSessionHost({
        config,
        sessionId,
        cwd,
        sessionLease,
        loadModule,
        observers: [
          {
            async onRecord(record) {
              if (record.type === "captain_reply") {
                replies.push(record.text);
              } else if (record.type === "captain_status") {
                await writeStream(stderr, `${record.message}\n`);
              } else if (config.scopedWorkflowId !== undefined &&
                (record.type === "player_event" || record.type === "captain_event") &&
                record.event?.type === "error" &&
                typeof record.event.payload?.message === "string"
              ) {
                const actor = record.type === "player_event" ? record.playerId : "Captain";
                const reason = record.event.payload.message.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
                await writeStream(stderr, `playbook run: ${actor} (${record.event.agent}): ${reason}\n`);
              } else if (verbose && record.type === "captain_telemetry") {
                await writeStream(stderr, `\u00b7 ${record.topic}\n`);
              }
            },
          },
          ...(replayObserver === undefined ? [] : [replayObserver]),
        ],
        ...(signal ? { signal } : {}),
        ...(adapterImports ? { adapterImports } : {}),
        ...(createCaptainRuntime ? { createCaptainRuntime } : {}),
        ...(createCaptainSessionId ? { createCaptainSessionId } : {}),
        createHostRuntime,
        ...(createEffectLedgerWriteAhead
          ? { createEffectLedgerWriteAhead }
          : {}),
        ...(restoreSnapshot !== undefined ? { restoreSnapshot } : {}),
        ...(reconcileUncertainTurnReplay
          ? { reconcileUncertainTurnReplay: true }
          : {}),
      });
      ({ shell, host, snapshot: baselineSnapshot } = created);
      uncertainRecord = await beforeBossTurn?.(
        baselineSnapshot,
        shell,
        created.reconcileRepositoryEffects,
      );
    } catch (error) {
      throw new HeadlessHostSetupError(error);
    }
    await assertBeforeBossTurn?.();
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Captain turn aborted");
    }
    const delivered = await host.runBossTurn(input, uncertainRecord?.uncertain?.attemptId);
    throwIfAborted(signal);
    if (
      replies.length !== 1 ||
      typeof replies[0] !== "string" ||
      replies[0].trim().length === 0
    ) {
      throw new Error(
        `Captain turn produced ${replies.length} usable Boss-visible replies; expected exactly one`,
      );
    }
    if (shell === undefined) {
      throw new Error("Captain shell host initialized without a shell");
    }
    const settlement = delivered?.settlement ?? shell.exportSettlement();
    if (settlement === undefined) {
      throw new Error(
        "Captain turn settled without an exportable session settlement",
      );
    }
    const { snapshot, unresolvedEffects, retentionUpdates } = settlement;
    if (
      snapshot.captain?.sessionId === sessionId ||
      snapshot.issuedSessionIds?.includes(sessionId)
    ) {
      throw new Error(
        "logical session id collided with an internal Captain session id",
      );
    }
    return {
      sessionId,
      reply: replies[0],
      snapshot,
      unresolvedEffects,
      retentionUpdates,
      result: shell.describeTurnResult?.(),
      config: cloneJson(config),
      cwd,
      uncertainRecord,
      ...(delivered && { deliveredRecord: delivered.record }),
      dispose: () => host.dispose(),
    };
  } catch (error) {
    if (host !== undefined) {
      try {
        await host.dispose();
      } catch (cleanupError) {
        const cleanupFailure = new CaptainSessionHostCleanupError(
          [error, cleanupError],
          `Captain session turn failed (${message(error)}) and host cleanup also failed: ${message(cleanupError)}`,
        );
        throw error instanceof HeadlessHostSetupError
          ? new HeadlessHostSetupError(cleanupFailure)
          : cleanupFailure;
      }
    }
    try {
      if (createdHost?.getInterruptedSettlement(uncertainRecord?.uncertain?.attemptId)) {
        await writeStream(stderr, 'The latest work is saved. Continue this session with a new instruction.\n');
      }
    } catch { /* Preserve the original turn or cleanup error. */ }
    throw error;
  }
}

// PBCLI-20/49: both presentations construct the same shell and cligent core.
// A caller supplies only observers and lifecycle ownership; the configured
// Captain, referenced-player roster, working directory, and restore boundary
// remain one implementation.
export class CaptainSessionHostCleanupError extends AggregateError {
  constructor(errors, messageText) {
    super(errors, messageText);
    this.name = "CaptainSessionHostCleanupError";
    this.code = "PLAYBOOK_CAPTAIN_HOST_CLEANUP_INCOMPLETE";
  }
}

async function createStoreEffectLedgerService(lease) {
  let mirror =
    (await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger();
  mirror = assertPlaybookEffectLedger(mirror);
  return Object.freeze({
    snapshot: () => mirror,
    async refresh() {
      mirror = assertPlaybookEffectLedger(
        (await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger(),
      );
      return mirror;
    },
    async writeAhead(authority, commands) {
      mirror = assertPlaybookEffectLedger(
        await lease.writeEffectLedger(authority, commands),
      );
      return mirror;
    },
  });
}

function effectLedgerSnapshotFromCapabilities(hostCapabilities) {
  const capabilities = Object.values(hostCapabilities);
  if (capabilities.length === 0) return emptyPlaybookEffectLedger();
  const mirror = assertPlaybookEffectLedger(
    capabilities[0].effectLedger.snapshot(),
  );
  for (const capability of capabilities.slice(1)) {
    if (
      !isDeepStrictEqual(
        assertPlaybookEffectLedger(capability.effectLedger.snapshot()),
        mirror,
      )
    ) {
      throw new Error(
        "schema-3 current-host capabilities disagree on their effect ledger",
      );
    }
  }
  return mirror;
}

function isCaptainSessionHostCleanupIncomplete(error) {
  if (error instanceof CaptainSessionHostCleanupError) return true;
  return (
    error instanceof HeadlessHostSetupError &&
    isCaptainSessionHostCleanupIncomplete(error.cause)
  );
}

// A saved actor result carries its string `guard`; the result of a player
// exchange that delivered no output (`{ exchange, account? }`) never does, so
// it is never injected as the step's result (recovery-27).
function isActorResult(result) {
  return result !== null && typeof result === 'object' && !Array.isArray(result) && typeof result.guard === 'string';
}

// A null position cannot be rehydrated. Use the saved scope identities
// to fold only the matching prefix of the pre-turn stack, against its own
// ledger. A step result or a later receipt cannot establish a new milestone.
function lostDelivery(record, changedBoundaries, changedOperations) {
  const { priorDelivery, steps } = record.uncertain.progress ?? {};
  if (!priorDelivery) return undefined;
  const frames = record.snapshot.frames;
  const { ownerSessionId, path } = priorDelivery;
  const owner = frames.find(frame => frame.sessionId === ownerSessionId);
  const stepOwns = steps.some(step => step.kind !== 'investigation' &&
    step.runtimeSessionId === ownerSessionId && (!owner || step.playbookId === owner.playbookId));
  const effectSessionId = owner?.runtime.retainedEffectSourceSessionId ?? ownerSessionId;
  const effectOwns = [...changedBoundaries, ...changedOperations].some(effect =>
    effect.runtimeSessionId === effectSessionId &&
    (!owner || effect.playbookId === undefined || effect.playbookId === owner.playbookId));
  if (!stepOwns && !effectOwns) return undefined;

  let folded;
  for (let index = path.length - 1; index >= 0; index--) {
    const { scopeId, relay } = path[index];
    const saved = frames[index].runtime.delivery ?? { scopeId, milestones: [], boundaryIds: [] };
    folded = folded ? mergeDeliveryRecords(saved, folded, relay === true) : saved;
  }
  const root = frames[0];
  const command = '/' + record.structuralProjection.catalog[root.playbookId].command;
  return projectDelivery(root.sessionId, command, folded, record.snapshot.effectLedger);
}

// recovery-27: admitting the answer appends a boundary and consumes the
// question before calling the player. A 20.0.0 step has no exchange number.
// Inspect the adjacent boundaries of this operation, not the last two steps
// of the run, which may include other work or an automatic answer.
function interruptedAnswer(operation, ledger, record) {
  if (operation.logicalReceipt !== undefined || operation.checkpoint !== undefined ||
      operation.pendingQuestion !== undefined || operation.playerContinuation !== undefined ||
      operation.checkpointRestorationEligible || operation.boundaryIds.length < 2) return false;
  const [questionId, answerId] = operation.boundaryIds.slice(-2);
  const before = record.snapshot.effectLedger;
  const answer = ledger.boundaries.find(boundary => boundary.boundaryId === answerId);
  // A recovery can itself be interrupted. Its retry marker gets a new
  // attempt id, but the pre-turn ledger still delimits the same work.
  if (answer.sequence <= before.boundaries.length) return false;
  const prior = before.logicalOperations.find(entry => entry.operationId === operation.operationId);
  if (prior?.boundaryIds.at(-1) === questionId) return prior.pendingQuestion !== undefined;
  // Captain can also answer a question asked in this very turn. In that
  // case the pre-turn snapshot cannot yet contain the pending question.
  const question = ledger.boundaries.find(boundary => boundary.boundaryId === questionId);
  return question.dispositions.includes('deferred') && question.check !== 'failed' &&
    question.semanticCandidate?.guard === 'needsBossReply';
}

export function restoreInterruptedProgress(record, ledger) {
  const base = record.snapshot;
  const progress = record.uncertain.progress;
  const current = assertPlaybookEffectLedger(ledger);
  if (!isPlaybookEffectLedgerMonotonicExtension(base.effectLedger, current)) {
    throw new Error('Captain recovery evidence changed incompatibly');
  }
  const steps = progress?.steps ?? [];
  const saved = progress?.snapshot;
  const changedBoundaries = current.boundaries.filter((boundary, index) => !isDeepStrictEqual(boundary, base.effectLedger.boundaries[index]));
  const changedOperations = current.logicalOperations.filter((operation, index) => !isDeepStrictEqual(operation, base.effectLedger.logicalOperations[index]));
  const noWork = isUncertainTurnDiscardable(record);
  // recovery-27: the answer Captain selected reached no player where it is
  // the attempt's last step and the ledger still binds its run's question,
  // under the session that owns the run's effects, an adopted source's
  // included. What Boss is told follows the restored position, which holds
  // the question again or does not; the controls say what Boss may do.
  const effectOwner = (step) => saved?.frames?.find((frame) => frame.sessionId === step.runtimeSessionId)
    ?.runtime.retainedEffectSourceSessionId ?? step.runtimeSessionId;
  const undelivered = (step) => step === steps.at(-1) && current.logicalOperations.some((operation) =>
    operation.pendingQuestion !== undefined && current.boundaries.some((boundary) =>
      boundary.runtimeSessionId === effectOwner(step) && operation.boundaryIds.includes(boundary.boundaryId)));
  const undeliveredAnswer = saved?.pendingBossQuestions?.length
    ? ' The answer did not reach the player; the question is pending again.'
    : ' The answer did not reach the player, and the restored run no longer holds its question.';
  const completion = steps.findLast((step) => step.kind === 'completion');
  const facts = steps.map((step) => {
    const name = `/${record.structuralProjection.catalog[step.playbookId].command}`;
    if (step.kind === 'completion') return `${name} ${step.result.terminalOutcome?.kind === 'failure' ? 'stopped with a failure' : 'finished'}. ${step.result.description ?? 'No result description was supplied.'}`;
    if (step.kind === 'answer') return `Captain selected the original task as the answer for ${name}. Questions: ${step.result.questions.map(({ question }) => JSON.stringify(question)).join('; ')}. Answer: ${JSON.stringify(step.result.instruction)}.${undelivered(step) ? undeliveredAnswer : ''}`;
    // recovery-18 / troubleshooting-9: an investigation is reported, never repeated.
    if (step.kind === 'investigation') return step.result === undefined
      ? `Captain started an investigation of the ${name} run; no diagnosis was saved, and it was not repeated. Nothing of the run changed.`
      : step.result.diagnosis !== undefined
        ? `Captain's investigation of the ${name} run found: ${step.result.diagnosis}`
        : `Captain's investigation of the ${name} run failed: ${step.result.failure}. Nothing of the run changed.`;
    if (step.kind === 'preparation') return step.result === undefined
      ? `Captain started preparation for ${name}; it may have used tools. No result was saved.`
      : `Captain preparation for ${name}: ${step.result.summary}`;
    // recovery-27 / call-continuation-16: an exchange of a player's call is
    // reported in its place; one started without its result is unfinished.
    if (step.exchange !== undefined) {
      const exchange = `${name} player call: exchange ${step.exchange.ordinal}`;
      return step.result === undefined
        ? `${exchange} started; no result was saved.`
        : isActorResult(step.result)
          ? `${exchange} result saved.`
          : `${exchange} ended without an outcome (${step.result.exchange}).`;
    }
    return `${name} ${step.kind} call: ${step.result === undefined ? 'started; no result was saved' : step.result?.status === undefined ? 'result saved' : `returned ${step.result.status}`}.`;
  });
  if (changedOperations.some(operation => interruptedAnswer(operation, current, record))) {
    facts.push('Your answer was accepted for delivery. The player may have acted. ' +
      'The effects are unresolved, so this step cannot be retried. Reconciliation cannot restore the call. ' +
      'Choose “Abandon unresolved workflow attempt” to end the run and keep your files.');
  }
  const workerReports = changedBoundaries.flatMap((boundary) => {
    const completedStep = steps.find((step) => step.kind === 'player' &&
      step.workerEvidence?.boundaryId === boundary.boundaryId);
    if (!completedStep) return [];
    const report = workerReportExcerpt(boundary, completedStep.workerEvidence.playerId, completedStep.result.guard);
    return report === undefined ? [] : [report];
  });
  // recovery-27: the progress saves no failure met beside the root's end: a run
  // switched away from may not have closed, a nested call may not have settled
  // cleanly. Only a turn that touched the ended run alone leaves no such doubt.
  const touchedOnlyEnded = completion !== undefined && saved !== undefined && [
    ...(base.frames ?? []).map((frame) => frame.sessionId),
    ...saved.issuedSessionIds.filter((id) => !base.issuedSessionIds.includes(id)),
  ].every((id) => id === completion.runtimeSessionId);
  const completedRoots = steps.filter((step) => step.kind === 'completion' && step.result.retention !== 'keep').map((step) => ({ kind: 'clear', rootPlaybookId: step.playbookId }));
  // troubleshooting-10: a saved investigation result stays the structured
  // outcome later investigations of that run read.
  const investigated = steps.findLast((step) => step.kind === 'investigation' && step.result !== undefined);
  const report = {
    ...(noWork ? { attempt: 'unprocessed' }
      : completion?.result.terminalOutcome?.kind === 'success' && touchedOnlyEnded && !saved.frames?.length ? { attempt: 'succeeded' } : {}),
    ...(investigated === undefined ? {} : { investigation: { rootSessionId: investigated.runtimeSessionId, ...investigated.result } }),
    retentionUpdates: completedRoots,
    effects: projectUnresolvedEffects(current, [
      ...changedBoundaries.map(({ boundaryId }) => ({ kind: 'boundary', boundaryId })),
      ...changedOperations.map(({ operationId }) => ({ kind: 'logical-operation', operationId })),
    ]),
    text: [noWork
      ? 'The last message was not processed. Your previous position and pending questions are restored; no work was repeated.'
      : saved
        ? completion && !saved.frames?.length
          ? 'The completed run is restored; no work was repeated.'
          : 'The run stopped. Its saved position is restored; no work was repeated. Choose how to continue. Before repeating unfinished work, confirm that the earlier worker has stopped and check any outside actions it may have taken.'
        : 'The exact stopping point was not saved. Delivery evidence extends only to the pre-turn snapshot. Later delivery is unknown. Files and repository evidence are preserved; no work was repeated. Check the saved work and stop any earlier worker before starting another attempt.', ...facts, ...(workerReports.length ? [workerRecoveryReportBlock(workerReports)] : [])].join('\n\n'),
  };
  if (noWork) return { snapshot: base, report };
  if (saved) {
    if (!isPlaybookEffectLedgerMonotonicExtension(saved.effectLedger, current)) throw new Error('Saved step evidence changed incompatibly');
    const frames = saved.frames?.map((frame) => {
      const checkpoint = frame.runtime.recoveryCheckpoint;
      const step = steps.find((entry) => entry.id === checkpoint?.id && entry.runtimeSessionId === frame.sessionId && entry.playbookId === frame.playbookId && entry.stateId === checkpoint?.stateId);
      const { failedEffectAttempt: priorAttempt, ...runtime } = frame.runtime;
      const interrupted = step !== undefined && checkpoint?.id === progress.positionStepId;
      // recovery-27: an attempt saved as none was saved before its boundary,
      // as an exchange's position is, so it too is read from the ledger.
      const attempts = priorAttempt && (interrupted || priorAttempt.attemptId === null)
        ? new Set(current.boundaries.filter(({ sequence }) => sequence > priorAttempt.boundaryPrefix).map(({ attemptId }) => attemptId)) : undefined;
      const failedEffectAttempt = attempts === undefined ? priorAttempt : attempts.size > 1 ? undefined
        : { boundaryPrefix: priorAttempt.boundaryPrefix, attemptId: attempts.values().next().value ?? null };
      return { ...frame, runtime: { ...runtime, effectLedger: current,
        ...(failedEffectAttempt === undefined ? {} : { failedEffectAttempt }),
        ...(!isActorResult(step?.result) || !interrupted ? {} : { recoveryCheckpoint: { ...checkpoint, result: step.result } }),
      } };
    });
    return { snapshot: assertPlaybookCaptainShellSnapshot({ ...saved, effectLedger: current, ...(frames ? { frames } : {}) }), report };
  }
  // An investigation changes nothing of the run it reached, so it owns no retained generation.
  const owners = new Set([...changedBoundaries, ...changedOperations, ...(progress?.steps ?? []).filter(({ kind }) => kind !== 'investigation')].map((entry) => entry.runtimeSessionId));
  const clears = Object.entries(record.retainedGenerations ?? {})
    .filter(([, generation]) => generation.frames.some((frame) => owners.has(frame.sessionId) || owners.has(frame.runtime.retainedEffectSourceSessionId)))
    .map(([rootPlaybookId]) => ({ kind: 'clear', rootPlaybookId }));
  const delivery = lostDelivery(record, changedBoundaries, changedOperations);
  const { frames, pendingBossQuestions, lastError, retainedEffectReconciliation, ...chat } = base;
  return {
    snapshot: assertPlaybookCaptainShellSnapshot({ ...chat, mode: 'chat', effectLedger: current }),
    report: { ...report, ...(delivery && { delivery }), retentionUpdates: [...completedRoots, ...clears], unresolvedEffects: report.effects },
  };
}

// A drained turn can retain its actual stopped stack without replaying work.
// This runs inside the shared Captain boundary, before any host can dispose it.
export async function settleInterruptedRecovery(shell, lease) {
  if (typeof lease.read !== 'function') return;
  const record = await lease.read();
  if (!record?.uncertain?.progress) return;
  const settlement = shell.exportSettlement();
  if (!settlement) return;
  return { attemptId: record.uncertain.attemptId, record: await lease.settle({ attemptId: record.uncertain.attemptId, ...settlement }) };
}

// playbook-cli-119: fix the comparison value before any runtime sees it.
// Only a missing player call can change the validated source.
function snapshotForRestore(source) {
  const snapshot = assertPlaybookCaptainShellSnapshot(source);
  if (snapshot.mode !== "engaged.parked") return snapshot;
  const frames = snapshot.frames.map((frame) => {
    const checkpoint = restoredCheckpoint(frame.runtime, frame.sessionId);
    if (checkpoint === frame.runtime.recoveryCheckpoint) return frame;
    return Object.freeze({
      ...frame,
      runtime: Object.freeze({ ...frame.runtime, recoveryCheckpoint: checkpoint }),
    });
  });
  return Object.freeze({ ...snapshot, frames: Object.freeze(frames) });
}

export async function createCaptainSessionHost({
  config,
  sessionId,
  cwd,
  sessionLease,
  loadModule,
  observers,
  adapterImports,
  createCaptainRuntime,
  createCaptainSessionId,
  createHostRuntime = createTmuxPlayRuntime,
  createEffectLedgerWriteAhead,
  restoreSnapshot,
  reconcileUncertainTurnReplay = false,
  signal,
  graphs = [],
  initialVisible = [],
  approvalHandler,
}) {
  if (restoreSnapshot !== undefined) await sessionLease.assertContinuable({ cwd, executionProjection: config });
  const hostCapabilities = await createRepositoryEffectCapabilities({
    cwd,
    catalog: config.catalog,
    sessionId,
    sessionLease,
    createWriteAhead:
      createEffectLedgerWriteAhead ?? createStoreEffectLedgerService,
  });
  const reconcileRepositoryEffects = async () => {
    await refreshRepositoryEffectCapabilities(hostCapabilities);
    await recoverIncompleteRepositoryEffects({
      catalog: config.catalog,
      capabilities: hostCapabilities,
    });
    return effectLedgerSnapshotFromCapabilities(hostCapabilities);
  };
  try {
    await reconcileRepositoryEffects();
  } catch (error) {
    if (!reconcileUncertainTurnReplay) throw error;
    throw new Error(
      `Captain uncertain turn repository-effect reconciliation failed: ${message(error)}`,
      { cause: error },
    );
  }
  const currentEffectLedger = () =>
    effectLedgerSnapshotFromCapabilities(hostCapabilities);
  const interrupted = reconcileUncertainTurnReplay && typeof sessionLease.read === 'function'
    ? await sessionLease.read() : undefined;
  let sourceSnapshot = restoreSnapshot;
  let interruptedReport;
  if (interrupted) {
    const restored = restoreInterruptedProgress(interrupted, currentEffectLedger());
    sourceSnapshot = restored.snapshot;
    interruptedReport = restored.report;
  } else if (sourceSnapshot && !isDeepStrictEqual(sourceSnapshot.effectLedger, currentEffectLedger())) {
    const recovered = await sessionLease.read?.();
    if (recovered?.state !== 'settled' || !isDeepStrictEqual(recovered.snapshot.effectLedger, currentEffectLedger())) {
      throw new Error('Captain session effect ledger requires reconciliation before source-state restoration');
    }
    sourceSnapshot = recovered.snapshot;
  }
  if (sourceSnapshot !== undefined && typeof sessionLease.readHints === "function") {
    sourceSnapshot = attachSessionHints(sourceSnapshot, await sessionLease.readHints());
  }
  if (sourceSnapshot !== undefined) sourceSnapshot = snapshotForRestore(sourceSnapshot);
  let presentationAttachments = [];
  const mediaProjector = createSessionMediaProjector({ lease: sessionLease, onEvidence: (asset, origin) => shell.recordMediaEvidence(asset, origin.runtimeSessionId) });
  const bufferedRecords = [];
  let presentationReady = false;
  const presentationTurnOffset = restoreSnapshot?.sequences.turn ?? 0;
  const approvals = createHostApprovalScope(approvalHandler, presentationTurnOffset);
  const forwardRecord = async (record) => {
    if (record.type === 'turn_started' && presentationAttachments.length) record = { ...record, turn: { ...record.turn, attachments: presentationAttachments } };
    const projected = presentationTurnOffset > 0 && typeof record.turnId === "number"
      ? { ...record, turnId: record.turnId + presentationTurnOffset, ...(record.type === "turn_started" ? { turn: { ...record.turn, id: record.turn.id + presentationTurnOffset } } : {}) }
      : record;
    for (const value of await mediaProjector.project(projected)) {
      for (const observer of observers ?? []) await observer.onRecord?.(value);
    }
  };
  const publication = deliveredClosePublication(forwardRecord, presentationTurnOffset);
  const bufferedObservers = [{ async onRecord(record) {
    if (!presentationReady) bufferedRecords.push(record);
    else await publication.observe(record);
  } }];
  const shell = createPlaybookCaptainShell(captainOptionsFromConfig(config), {
    discoverModels: (adapter, signal) => discoverAgentModels(adapter, { cwd, signal }),
    presentTerminalOutputFor: config.scopedWorkflowId,
    onTurnAttachments: (references) => { presentationAttachments = references; },
    beginPreparationMedia: (runtimeSessionId) => mediaProjector.beginPreparation(runtimeSessionId),
    abortPreparation: (reason) => host?.abortActiveTurn(typeof reason === 'string' ? reason : 'Captain preparation exceeded its 150-second limit'),
    loadModule,
    hostCapabilities,
    ...(typeof sessionLease.resolveAttachments === 'function' ? { resolveAttachments: (references, signal) => sessionLease.resolveAttachments(references, { signal }) } : {}),
    ...(typeof sessionLease.recordProgress === 'function' ? {
      recordProgress: (change) => sessionLease.recordProgress(change),
    } : {}),
    // troubleshooting-1: the replay record, read-only, where the lease has it.
    ...(typeof sessionLease.readStream === 'function' ? {
      readRunRecord: (options) => sessionLease.readStream(options),
    } : {}),
    continuity: {
      async beforeCall(participantId, rootId) {
        if (sessionLease.clearHint) await sessionLease.clearHint(participantId, rootId);
        else await sessionLease.assertOwner();
      },
      acknowledged(participantId, token, rootId) { sessionLease.acknowledgeHint?.(participantId, token, rootId); },
      adopted(source, target) { sessionLease.moveHints?.(source, target); },
      async reset(participantId, reason) { await sessionLease.append({ type: "continuity_reset", timestamp: Date.now(), participantId, reason }); },
    },
    unresolvedEffectSettlement: {
      begin: (input) => sessionLease.beginUnresolvedEffectAbandonment(input),
      complete: (input) =>
        sessionLease.completeUnresolvedEffectAbandonment(input),
    },
    ...(createCaptainRuntime ? { createCaptainRuntime } : {}),
    ...(createCaptainSessionId
      ? { createSessionId: createCaptainSessionId }
      : {}),
  });
  let host;
  let interruptedSettlement;
  try {
    const captain = captainHostBoundary(shell, sourceSnapshot, sessionLease, (record) => { interruptedSettlement = record; });
    host = await createHostRuntime({
      captain,
      captainConfig: projectHostAgent(
        config.captain,
        "Captain execution config.captain",
      ),
      players: config.players.map(({ id, ...agent }) => ({
        id,
        ...projectHostAgent(agent, `Captain execution config.players.${id}`),
      })),
      cwd,
      observers: bufferedObservers,
      ...(approvals.handler ? { approvalHandler: approvals.handler } : {}),
      ...(signal ? { signal } : {}),
      ...(adapterImports ? { adapterImports } : {}),
    });
    const snapshot = shell.exportSnapshot();
    if (snapshot === undefined) {
      throw new Error(
        "Captain shell initialized without an exportable session snapshot",
      );
    }
    if (
      sourceSnapshot !== undefined &&
      !isDeepStrictEqual(snapshot, sourceSnapshot)
    ) {
      throw new Error("restored Captain snapshot changed before the Boss turn");
    }
    if (sessionId !== undefined) {
      assertLogicalSessionIdDistinct({ sessionId, snapshot });
    }
    if (typeof sessionLease.recordContext === "function") {
      await sessionLease.recordContext(validateSessionContext({
        type: "session_context", timestamp: Date.now(), contextVersion: 1,
        captainId: snapshot.captain.sessionId, configuration: config,
        graphs: Object.keys(config.catalog).map((playbookId) => ({ playbookId, graph: graphs.find((item) => item.playbookId === playbookId)?.graph ?? null })), initialVisible,
      }));
    }
    presentationReady = true;
    for (const record of bufferedRecords) await publication.observe(record);
    if (interruptedReport) {
      shell.setTurnAttachments(interrupted.uncertain.attachments ?? []);
      shell.selectInterruptedReport(interrupted.uncertain.input, interruptedReport);
    }
    let turnTail = Promise.resolve();
    const runLeasedTurn = (input, attemptId) => {
      const turn = turnTail.then(async () => {
        try {
          await host.runBossTurn(input);
          return await publication.settle(shell, sessionLease, attemptId, signal);
        } finally {
          publication.discard();
        }
      });
      turnTail = turn.catch(() => {});
      return turn;
    };
    // Route late runtime observers through the same fence as the observers
    // supplied at open. Keep Cligent as the owner of cancellation and disposal.
    const observedHost = {
      runBossTurn: runLeasedTurn,
      abortActiveTurn(reason) {
        publication.abort(reason);
        host.abortActiveTurn(reason);
      },
      async dispose() {
        publication.abort('session host disposed');
        try { await host.dispose(); } finally { await turnTail; }
      },
      ...(host.addObserver && { addObserver: observer => host.addObserver({
        onRecord: record => publication.dispatch(record, value => observer.onRecord(value)),
      }) }),
    };
    return { shell, host: observedHost, snapshot, reconcileRepositoryEffects, cancelPendingApprovals: approvals.close, getInterruptedSettlement: (attemptId) => attemptId !== undefined && interruptedSettlement?.attemptId === attemptId ? interruptedSettlement.record : undefined };
  } catch (error) {
    approvals.close();
    let cleanupError;
    try {
      if (host !== undefined) await host.dispose();
      else await shell.dispose?.();
    } catch (cause) {
      cleanupError = cause;
    }
    if (cleanupError !== undefined) {
      throw new CaptainSessionHostCleanupError(
        [error, cleanupError],
        `Captain session host construction failed (${message(error)}) and cleanup also failed: ${message(cleanupError)}`,
      );
    }
    throw error;
  }
}

// The shell emits its delivered transition first. From there even the
// terminal record is private until the ordinary lease settlement returns.
function deliveredClosePublication(publish, turnOffset) {
  let started, replyCount = 0, held, interruption;
  const dispatch = (record, send) => {
    if (held) held.push({ record, send });
    else return send(record);
  };
  return {
    dispatch,
    abort(reason) {
      if (held) interruption = new Error(reason ?? 'Delivered close interrupted');
    },
    async observe(record) {
      if (record.type === 'turn_started') {
        started = record.turnId;
        replyCount = 0;
      } else if (record.type === 'captain_reply') {
        replyCount++;
      }
      if (record.type === 'captain_telemetry' &&
          record.topic === 'playbook.captain.fsm.state' && record.payload?.event === 'delivered') {
        held ??= [];
      }
      await dispatch(record, publish);
    },
    async settle(shell, lease, attemptId, signal) {
      if (!held) return;
      const records = held.filter(entry => entry.send === publish).map(entry => entry.record);
      const event = records[0];
      const reply = records.find(record => record.type === 'captain_reply');
      const terminals = records.filter(record => record.type === 'turn_finished' || record.type === 'turn_aborted');
      if (!Number.isSafeInteger(started) || started !== event.turnId || replyCount !== 1 ||
          reply?.turnId !== started || typeof reply.text !== 'string' || !reply.text.trim() ||
          terminals.length !== 1 || terminals[0].type !== 'turn_finished' ||
          terminals[0].turnId !== started) {
        throw new Error('Delivered close did not finish with one matching reply and terminal');
      }
      const settlement = shell.exportSettlement();
      const turnId = started + turnOffset;
      const outcome = settlement?.snapshot.journal.find(record =>
        record.turnId === turnId && record.kind === 'outcome' && record.payload?.ending?.kind === 'delivered');
      if (settlement?.snapshot.sequences.turn !== turnId ||
          !outcome || !isDeepStrictEqual(outcome.payload.ending.delivery, event.payload.delivery)) {
        throw new Error('Delivered close has no matching journal ending');
      }
      throwIfAborted(signal);
      if (interruption) throw interruption;
      // Low-level embedders can begin their own leased turn. The CLI and the
      // portable controller already hold its attempt id.
      const expectedAttempt = attemptId ?? (await lease.read())?.uncertain?.attemptId;
      const saved = await lease.settle({ attemptId: expectedAttempt, ...settlement });
      // Keep the gate installed while a slow observer drains. Session-lane
      // records arriving during replacement or display join the same queue.
      for (const { record, send } of held) {
        throwIfAborted(signal);
        if (interruption) throw interruption;
        await send(record);
      }
      held = undefined;
      return { record: saved, settlement };
    },
    discard() {
      held = undefined;
      interruption = undefined;
    },
  };
}

// Callback liveness belongs to the host, independently of durable turn state.
// Closing this scope denies waits without cancelling ordinary graceful work.
function createHostApprovalScope(handler, turnOffset) {
  const lifetime = new AbortController();
  return {
    close: () => lifetime.abort('session host closing'),
    handler: typeof handler !== 'function' ? undefined : (envelope, { signal }) => {
      if (lifetime.signal.aborted || signal.aborted) return Promise.resolve('deny');
      const controller = new AbortController();
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (decision) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', cancel);
          lifetime.signal.removeEventListener('abort', cancel);
          if (!envelope.request.choices.includes(decision)) controller.abort('Invalid approval decision');
          resolve(decision);
        };
        const fail = (error) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', cancel);
          lifetime.signal.removeEventListener('abort', cancel);
          controller.abort(error);
          reject(error);
        };
        const cancel = () => {
          controller.abort(signal.aborted ? signal.reason : lifetime.signal.reason);
          finish('deny');
        };
        signal.addEventListener('abort', cancel, { once: true });
        lifetime.signal.addEventListener('abort', cancel, { once: true });
        Promise.resolve().then(() => {
          if (settled) return 'deny';
          return handler({ ...envelope, turnId: envelope.turnId + turnOffset }, { signal: controller.signal });
        }).then(finish, fail);
      });
    },
  };
}

// PBCLI-55: both presentations install one authoritative retention map at the
// same post-shell, pre-turn boundary. Fresh-session guarded initialization
// publishes either the intentional empty boundary or the transferred map.
export async function installRetainedGenerationsForLaunch({
  lease,
  shell,
  freshBoundary,
  onFreshRecord,
  onLegacyRecord,
  onInvalidRecord,
  mayAdoptFrom,
  retainedGenerations,
  reconcileRepositoryEffects,
}) {
  let authoritative = retainedGenerations;
  // PBCLI-53: a fresh target takes the reported evidence of the record its
  // initialization published, a transferred predecessor's included.
  let reported;
  if (freshBoundary !== undefined) {
    const record = await lease.initializeSettledWithPredecessor({
      ...freshBoundary,
      onLegacyRecord,
      onInvalidRecord,
      ...(mayAdoptFrom === undefined ? {} : { mayAdoptFrom }),
    });
    authoritative = record.retainedGenerations ?? {};
    reported = record.snapshot.reportedEvidence;
  } else if (lease.readHints) {
    authoritative = attachRetainedHints(authoritative, await lease.readHints());
  }
  await reconcileRepositoryEffects?.();
  if (freshBoundary !== undefined) {
    onFreshRecord?.(await lease.read());
  }
  await (reported === undefined
    ? shell.installRetainedGenerations(authoritative)
    : shell.installRetainedGenerations(authoritative, reported));
  await lease.assertOwner();
  return authoritative;
}

// PBCLI-20: restoration enters through the host's one init boundary. The
// restored shell is fresh and receives restore instead of init, never both.
function captainHostBoundary(shell, restoreSnapshot, sessionLease, onInterrupted) {
  return {
    init: (session) =>
      restoreSnapshot === undefined
        ? shell.init(session)
        : shell.restore(session, restoreSnapshot),
    async handleBossTurn(turn, context) {
      onInterrupted(undefined);
      try {
        const result = await shell.handleBossTurn(turn, context);
        context.signal.throwIfAborted();
        return result;
      } catch (error) {
        try { onInterrupted(await settleInterruptedRecovery(shell, sessionLease)); }
        catch (settlementError) {
          throw new AggregateError([error, settlementError], `Captain turn stopped (${message(error)}) and its state could not be saved (${message(settlementError)})`);
        }
        throw error;
      }
    },
    prepareDispose: () => shell.prepareDispose?.(),
    dispose: () => shell.dispose?.(),
  };
}

// Host-neutral execution-only projection. It is detached from the frozen
// launch plan and intentionally excludes layout, theme, and notifications.
function selectWorkflowExecution(plan, input) {
  const parsed = parseRegisteredCommand(input);
  if (parsed === undefined) return plan;
  const selected = Object.values(plan.catalog).find(({ command }) => command === parsed.command);
  if (selected?.executionCaptain === undefined) return plan;
  return {
    ...plan,
    scopedWorkflowId: selected.id,
    captain: selected.executionCaptain,
  };
}

export function executionConfigFromPlan(plan) {
  return validateCaptainSessionExecutionProjection({
    schemaVersion: 2,
    ...(plan.scopedWorkflowId === undefined ? {} : { scopedWorkflowId: plan.scopedWorkflowId }),
    captain: plan.captain,
    players: plan.players.map(({ id, agent }) => ({ id, ...agent })),
    catalog: Object.fromEntries(
      Object.entries(plan.catalog).map(([id, item]) => [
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
          roles: item.roles,
          options: item.options,
        },
      ]),
    ),
  });
}

// PBCLI-22/23: uncertain retry consumes only its exact attempted execution
// projection. Pure record validation and structural compatibility precede the
// complete stored-catalog prepare-before-import transaction.
export async function validateFrozenExecutionConfig(
  structuralProjection,
  executionProjection,
  { loadModule, prepareRegistryModule },
) {
  const config = assertCaptainSessionExecutionCompatible(
    structuralProjection,
    executionProjection,
  );
  assertFrozenTuningSupported(config);
  const catalogItems = Object.entries(config.catalog);

  // Preserve the complete-catalog preparation transaction: prepare every
  // stored canonical module before importing any. A hook may provision the
  // module's dependencies but cannot rewrite the frozen module identity.
  for (const [id, item] of catalogItems) {
    if (prepareRegistryModule === undefined) continue;
    let prepared;
    try {
      prepared = await prepareRegistryModule({
        id,
        from: item.from,
        authoredFrom: item.from,
      });
    } catch (cause) {
      throw new Error(
        `stored playbook ${JSON.stringify(id)} failed to prepare: ${message(cause)}`,
      );
    }
    if (prepared !== undefined && prepared !== item.from) {
      throw new Error(
        `stored playbook ${JSON.stringify(id)} preparation changed its frozen module identity`,
      );
    }
  }

  for (const [id, item] of catalogItems) {
    let mod;
    try {
      mod = await loadModule(item.from);
    } catch (cause) {
      throw new Error(
        `stored playbook ${JSON.stringify(id)} failed to import: ${message(cause)}`,
      );
    }
    const entryLabel = `stored playbook ${JSON.stringify(id)} exposes no valid registry entry`;
    const entry = snapshotRegistryEntry(mod?.default, entryLabel);
    if (invalidRegistryEntryReason(entry) !== undefined) {
      throw new Error(entryLabel);
    }
    if (
      entry.id !== id ||
      entry.command !== item.manifestCommand ||
      entry.intent !== item.intent ||
      entry.artifactSchema !== item.artifactSchema ||
      !isDeepStrictEqual(entry.requiredRoleIds, item.requiredRoleIds) ||
      !isDeepStrictEqual(entry.concurrentRoleSets, item.concurrentRoleSets)
    ) {
      throw new Error(
        `stored playbook ${JSON.stringify(id)} no longer matches its recorded manifest identity. ` +
        'Finish this job with the original version and definitions before upgrading, or start a new job.',
      );
    }
  }
  return config;
}

// Fast mode, the subagent model and the subagent effort are adapter-scoped
// tuning (DR-075, DR-076): a frozen record re-validates each present value
// against its adapter. Cligent serves the subagent effort exactly where it
// serves a subagent model, so one capability assertion covers both.
const FROZEN_ADAPTER_SCOPED_TUNING = [
  ["fastMode", assertFastModeSupported],
  ["subagentModel", assertSubagentModelSupported],
  ["subagentEffort", assertSubagentModelSupported],
];

function assertFrozenTuningSupported(config) {
  const assertSupported = (record, adapter, path) => {
    ultracodeForCall(adapter, record.ultracode, path);
    for (const [field, assertFieldSupported] of FROZEN_ADAPTER_SCOPED_TUNING) {
      if (record[field] !== undefined) {
        assertFieldSupported(adapter, `${path} ${field}`);
      }
    }
  };
  assertSupported(config.captain, config.captain.adapter, "stored Captain");

  const playerAdapters = new Map();
  for (const player of config.players) {
    playerAdapters.set(player.id, player.adapter);
    assertSupported(
      player,
      player.adapter,
      `stored player ${JSON.stringify(player.id)}`,
    );
  }

  for (const [playbookId, item] of Object.entries(config.catalog)) {
    for (const [roleId, binding] of Object.entries(item.roles)) {
      if (
        binding.ultracode === undefined && FROZEN_ADAPTER_SCOPED_TUNING.every(
          ([field]) => binding[field] === undefined,
        )
      ) {
        continue;
      }
      const adapter = playerAdapters.get(binding.playerId);
      if (adapter === undefined) {
        throw new Error(
          `stored playbook ${JSON.stringify(playbookId)} role ` +
            `${JSON.stringify(roleId)} names an unknown player`,
        );
      }
      assertSupported(
        binding,
        adapter,
        `stored playbook ${JSON.stringify(playbookId)} role ` +
          `${JSON.stringify(roleId)}`,
      );
    }
  }
}

function adaptersFromExecutionConfig(config) {
  const selected = scopedPlayerIds(config.catalog, config.scopedWorkflowId);
  return [
    ...new Set([
      config.captain.adapter,
      ...config.players.filter(({ id }) => selected === undefined || selected.has(id)).map(({ adapter }) => adapter),
    ]),
  ];
}

function assertLogicalSessionIdDistinct(record) {
  if (
    record.snapshot.captain?.sessionId === record.sessionId ||
    (Array.isArray(record.snapshot.issuedSessionIds) &&
      record.snapshot.issuedSessionIds.includes(record.sessionId))
  ) {
    throw new Error(
      "logical session id collides with an internal Captain session id",
    );
  }
}

function memoizedModuleLoader(loadModule) {
  const modules = new Map();
  return (specifier) => {
    if (!modules.has(specifier)) {
      modules.set(
        specifier,
        Promise.resolve().then(() => loadModule(specifier)),
      );
    }
    return modules.get(specifier);
  };
}

export function captainOptionsFromConfig(config) {
  return {
    playbooks: Object.fromEntries(
      Object.entries(config.catalog).map(([id, item]) => [
        id,
        {
          from: item.from,
          command: item.command,
          roles: cloneJson(item.roles),
          options: cloneJson(item.options),
        },
      ]),
    ),
    sessionAgents: {
      captain: cloneJson(config.captain),
      players: Object.fromEntries(
        config.players.map(({ id, ...agent }) => [id, cloneJson(agent)]),
      ),
    },
    ...(typeof config.captain.adapter === "string" &&
    config.captain.adapter.length > 0
      ? { captainAdapter: config.captain.adapter }
      : {}),
  };
}

export async function presentHeadlessCaptainTurn(
  { sessionId, reply },
  { stdout, json = false, result },
) {
  await writeStream(
    stdout,
    `${json ? JSON.stringify({ sessionId, reply, ...(result === undefined ? {} : { result }) }) : reply}\n`,
  );
}

export function parseRunArgs(argv) {
  const parsed = {
    input: undefined,
    withPaths: [],
    modulePairs: [],
    noProvision: false,
    json: false,
    requireSuccess: false,
    verbose: false,
    continue: false,
    sessionId: undefined,
    retryUncertain: false,
    discardUncertain: false,
    help: false,
    terminated: false,
  };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") {
      parsed.terminated = true;
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") parsed.help = true;
    else if (arg === "--json") parsed.json = true;
    else if (arg === "--require-success") parsed.requireSuccess = true;
    else if (arg === "--verbose") parsed.verbose = true;
    else if (arg === "--no-provision") parsed.noProvision = true;
    else if (arg === "--retry-uncertain") {
      if (parsed.retryUncertain) {
        throw new Error("--retry-uncertain may be specified only once");
      }
      parsed.retryUncertain = true;
    } else if (arg === "--discard-uncertain") {
      if (parsed.discardUncertain) {
        throw new Error("--discard-uncertain may be specified only once");
      }
      parsed.discardUncertain = true;
    } else if (arg === "--continue") {
      if (parsed.continue)
        throw new Error("--continue may be specified only once");
      parsed.continue = true;
    } else if (arg === "--session") {
      const value = argv[index + 1];
      if (value === undefined || value === "") {
        throw new Error("--session needs a UUID value");
      }
      if (parsed.sessionId !== undefined) {
        throw new Error("--session may be specified only once");
      }
      parsed.sessionId = value;
      index += 1;
    } else if (arg.startsWith("--session=")) {
      const value = arg.slice("--session=".length);
      if (value === "") throw new Error("--session needs a UUID value");
      if (parsed.sessionId !== undefined) {
        throw new Error("--session may be specified only once");
      }
      parsed.sessionId = value;
    } else if (arg === "--with") {
      const value = argv[index + 1];
      if (value === undefined || value === "") {
        throw new Error("--with needs a value");
      }
      parsed.withPaths.push(value);
      index += 1;
    } else if (arg.startsWith("--with=")) {
      const value = arg.slice("--with=".length);
      if (value === "") throw new Error("--with needs a value");
      parsed.withPaths.push(value);
    } else if (arg === "--module" || arg.startsWith("--module=")) {
      // PBCLI-94 (DR-083): one `<id>=<specifier>` per playbook id.
      const pair = parseModuleFlagValue(
        arg === "--module" ? argv[index + 1] : arg.slice("--module=".length),
      );
      if (arg === "--module") index += 1;
      if (parsed.modulePairs.some(([id]) => id === pair[0])) {
        throw new Error(
          `--module names playbook ${JSON.stringify(pair[0])} more than once`,
        );
      }
      parsed.modulePairs.push(pair);
    } else if (
      RETIRED_FLAGS.has(arg) ||
      [...RETIRED_FLAGS].some((flag) => arg.startsWith(`${flag}=`))
    ) {
      throw new Error(
        `${arg.split("=")[0]} was removed; configure the shared Captain session in playbook.config.yaml or a --with overlay`,
      );
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown option ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length > 1) {
    throw new Error(
      "expected at most one [input] argument; quote multi-word input as one shell argument",
    );
  }
  if (parsed.continue && parsed.sessionId !== undefined) {
    throw new Error("--continue and --session are mutually exclusive");
  }
  if (parsed.retryUncertain && parsed.discardUncertain) {
    throw new Error(
      "--retry-uncertain and --discard-uncertain are mutually exclusive",
    );
  }
  if (
    (parsed.retryUncertain || parsed.discardUncertain) &&
    parsed.sessionId === undefined
  ) {
    throw new Error(
      "--retry-uncertain and --discard-uncertain require --session <id>",
    );
  }
  if (
    (parsed.retryUncertain || parsed.discardUncertain) &&
    (parsed.continue || positionals.length > 0)
  ) {
    throw new Error(
      "uncertain-turn recovery accepts only an explicit --session and no input",
    );
  }
  if (
    parsed.discardUncertain &&
    (parsed.json || parsed.verbose || parsed.noProvision)
  ) {
    throw new Error(
      "--discard-uncertain does not accept --json, --verbose, or --no-provision",
    );
  }
  if (parsed.discardUncertain && parsed.requireSuccess) {
    throw new Error(
      "--discard-uncertain does not accept --require-success; it presents no turn",
    );
  }
  if (
    (parsed.retryUncertain || parsed.discardUncertain) &&
    parsed.withPaths.length > 0
  ) {
    throw new Error("--with is unavailable during uncertain-turn recovery");
  }
  if (
    (parsed.retryUncertain || parsed.discardUncertain) &&
    parsed.modulePairs.length > 0
  ) {
    throw new Error("--module is unavailable during uncertain-turn recovery");
  }
  if (
    parsed.sessionId !== undefined &&
    !SESSION_ID_PATTERN.test(parsed.sessionId)
  ) {
    throw new Error("--session needs a canonical UUID value");
  }
  parsed.input = positionals[0];
  return parsed;
}

async function resolveBossInput(input, options, stderr) {
  let resolved = input;
  if (resolved === undefined) {
    try {
      resolved = await awaitWithAbort(
        (options.readStdin ?? readAllStdin)(),
        options.signal,
      );
    } catch (error) {
      await writeStream(
        stderr,
        `playbook run: cannot read stdin: ${message(error)}\n`,
      );
      return { ok: false };
    }
  }
  if (resolved.trim().length === 0) {
    await writeStream(
      stderr,
      "playbook run: empty input; pass one argument or pipe a Boss message on stdin\n",
    );
    return { ok: false };
  }
  return { ok: true, input: resolved };
}

async function awaitWithAbort(value, signal) {
  if (signal === undefined) return value;
  if (signal.aborted) throw signal.reason ?? new Error("operation aborted");
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason ?? new Error("operation aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([value, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason ?? new Error("operation aborted");
  }
}

function registryPreparer(args, options, stderr) {
  return (
    options.prepareRegistryModule ??
    prepareConfiguredRegistries({
      enabled: !args.noProvision,
      stderr,
      hostRoots: options.hostRoots,
      commandName: "playbook run",
    })
  );
}

function createAttemptId(options) {
  const attemptId = (options.createAttemptId ?? randomUUID)();
  if (typeof attemptId !== "string" || !UUID_PATTERN.test(attemptId)) {
    throw new Error(
      `uncertain turn attempt id generator returned a non-UUID value: ${JSON.stringify(attemptId)}`,
    );
  }
  return attemptId;
}

async function releaseLease(lease) {
  if (lease === undefined) return undefined;
  const replayChannel = HEADLESS_REPLAY_CHANNELS.get(lease);
  try {
    const status = await lease.release();
    await reportHeadlessReplay(replayChannel, status);
    HEADLESS_REPLAY_CHANNELS.delete(lease);
    return undefined;
  } catch (error) {
    await reportHeadlessReplay(replayChannel);
    return error;
  }
}

function createHeadlessReplayChannel({ lease, sessionId, stderr }) {
  if (
    typeof lease?.append !== "function" ||
    typeof lease?.streamStatus !== "function"
  ) {
    return undefined;
  }
  let warningPending = false;
  let warningAttempted = false;
  const replay = createReplayRecordObserver({
    lease,
    onIncomplete() {
      warningPending = true;
    },
  });
  const channel = Object.freeze({
    ...replay,
    async flushWarning() {
      if (!warningPending || warningAttempted) return;
      warningAttempted = true;
      try {
        await writeStream(
          stderr,
          `playbook run: ${replayIncompleteMessage(sessionId)}\n`,
        );
      } catch {
        // The bounded warning is best-effort and never changes run outcome.
      }
    },
  });
  HEADLESS_REPLAY_CHANNELS.set(lease, channel);
  return channel;
}

async function reportHeadlessReplay(channel, status) {
  if (channel === undefined) return;
  await channel.reportIfIncomplete(status);
  await channel.flushWarning();
}

async function reportUncertainSession(stderr, sessionId, hasRecordedWork = false) {
  await writeStream(
    stderr,
    [
      `playbook run: Captain session ${JSON.stringify(sessionId)} has an uncertain turn and will not be replayed automatically`,
      hasRecordedWork
        ? "Retry restores and reports the saved work without running it. Discard is unavailable because work or repository evidence was recorded."
        : "Retry restores and reports without running work. Discard abandons the attempted turn only when no work was recorded.",
      `playbook run --session ${sessionId} --retry-uncertain`,
      ...(hasRecordedWork ? [] : [`playbook run --session ${sessionId} --discard-uncertain`]),
      "",
    ].join("\n"),
  );
}

export async function reportSkippedCaptainSession(
  stderr,
  commandName,
  kind,
  { sessionId, path, schemaVersion, reason },
) {
  const explanation = reason ?? `schema ${JSON.stringify(schemaVersion)} is unsupported`;
  await writeStream(
    stderr,
    `${commandName}: skipping ${kind} Captain session ${JSON.stringify(sessionId)} at ${JSON.stringify(path)} because ${explanation}; move it outside the sessions directory or remove it to silence this warning\n`,
  );
}

function replayInvocation(argv, args, input) {
  if (args.retryUncertain || args.discardUncertain) {
    return ["run", ...argv];
  }
  if (args.input !== undefined) return ["run", ...argv];
  return args.terminated
    ? ["run", ...argv, input]
    : ["run", ...argv, "--", input];
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

async function readAllStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function writeStream(stream, text) {
  const ready = stream.write(text);
  if (ready !== false || typeof stream.once !== "function") return;
  await new Promise((resolvePromise, rejectPromise) => {
    const onDrain = () => {
      stream.off?.("error", onError);
      resolvePromise();
    };
    const onError = (error) => {
      stream.off?.("drain", onDrain);
      rejectPromise(error);
    };
    stream.once("drain", onDrain);
    stream.once("error", onError);
  });
}

function runHelpText(userConfigPath) {
  return [
    "Usage:",
    "  playbook run [--with <path>]... [--module <id>=<specifier>]...",
    "               [--no-provision] [--json] [--require-success]",
    "               [--verbose] [--] [input]",
    "  playbook run (--continue | --session <id>) [--with <path>]...",
    "               [--module <id>=<specifier>]... [--no-provision] [--json]",
    "               [--require-success] [--verbose] [--] [reply]",
    "  playbook run --session <id> --retry-uncertain [--no-provision]",
    "               [--json] [--require-success] [--verbose]",
    "  playbook run --session <id> --discard-uncertain",
    "",
    "  [input]  one exact Boss message; read verbatim from stdin when omitted",
    "  --        end options so a flag-shaped input remains Boss text",
    "",
    `Default config: ${userConfigPath}`,
    "",
    "A new run uses the same configured Captain, enabled playbooks, players,",
    "options, overlays, provisioning, and readiness gate as interactive",
    "`playbook`. Enable an external registry in that config, then invoke its",
    "effective /command through Captain. The former positional registry,",
    "resume, and run-only binding surfaces have been removed.",
    "Stable agents live under top-level players; every playbook-local role",
    "binds explicitly under playbooks.<id>.roles. Equal player ids share one",
    "conversation within a root job, including nested playbooks. Each new",
    "job starts fresh and distinct ids remain isolated.",
    "Legacy playbooks.<id>.players is rejected and is not auto-migrated,",
    "because choosing new ids decides sharing versus isolation.",
    "Bare continuation prefers the newest session stored for the invoking",
    "working directory and reports when it uses the global newest fallback.",
    "An ordinary continued run restores that stored structure and working",
    "directory, then reads current config and overlays for model, effort,",
    "fast mode, subagent model, and subagent effort.",
    "Uncertain retry only restores and reports; later work uses current settings.",
    "",
    "Options:",
    "  --with <path>    overlay a generic config fragment (repeatable)",
    "  --module <id>=<specifier>",
    "                   supply playbook <id>'s module ahead of its",
    "                   playbooks.<id>.from (repeatable, one per id); a",
    "                   continuation without either uses the stored module",
    "  --no-provision   do not provision thin filesystem registry engines",
    "  --continue       prefer this working directory, else global newest",
    "  --session <id>   reply to one durable Captain session UUID",
    "  --retry-uncertain restore and report interrupted work without running it",
    "  --discard-uncertain discard only an attempt with no recorded work",
    '  --json           print exactly {"sessionId", "reply"}',
    "  --require-success",
    "                   exit 0 only when the turn's run ended in success, 3",
    "                   when a run waits for your next message, and 4 for any",
    '                   other settled turn; --json also prints "result"',
    "  --verbose        print Captain telemetry topics to stderr",
    "  -h, --help       print this help without reading input or config",
    "",
  ].join("\n");
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}
