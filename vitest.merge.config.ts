// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

/**
 * The files the merge checks leave to the full checks: those that take ten
 * seconds or more in a hosted run of `pnpm test` (release-55). Any file not
 * named here runs in both.
 */
export const fullChecksOnly = [
  'reference/sdlc/branch.playbook/branch.playbook.test.ts',
  'reference/sdlc/code.playbook/add.integration.test.ts',
  'reference/sdlc/code.playbook/captain-frontend-parity.integration.test.ts',
  'reference/sdlc/code.playbook/captain-investigation-adapter.integration.test.ts',
  'reference/sdlc/code.playbook/captain-process-loss.integration.test.ts',
  'reference/sdlc/code.playbook/captain-recovery-progress.integration.test.ts',
  'reference/sdlc/code.playbook/captain-recovery.integration.test.ts',
  'reference/sdlc/code.playbook/captain-repository-entry.integration.test.ts',
  'reference/sdlc/code.playbook/captain-stop-delivery.integration.test.ts',
  'reference/sdlc/code.playbook/carried-reports.integration.test.ts',
  'reference/sdlc/code.playbook/cli-storage.integration.test.ts',
  'reference/sdlc/code.playbook/code-intent-review.integration.test.ts',
  'reference/sdlc/code.playbook/code.playbook.test.ts',
  'reference/sdlc/code.playbook/durable-progress.integration.test.ts',
  'reference/sdlc/code.playbook/headless-require-success.integration.test.ts',
  'reference/sdlc/code.playbook/headless-run.test.ts',
  'reference/sdlc/code.playbook/host-close-delivered.integration.test.ts',
  'reference/sdlc/code.playbook/ledger-reports.integration.test.ts',
  'reference/sdlc/code.playbook/repository-effects.test.ts',
  'reference/sdlc/code.playbook/review-assessment-routing.integration.test.ts',
  'reference/sdlc/code.playbook/session-log-storage.integration.test.ts',
  'reference/sdlc/code.playbook/v20-questions.integration.test.ts',
  'reference/sdlc/code.playbook/v20-recovery.integration.test.ts',
  'reference/sdlc/code.playbook/v20-restore.integration.test.ts',
  'reference/sdlc/decide.playbook/decide.playbook.test.ts',
  'reference/sdlc/pr.playbook/pr-local-update.integration.test.ts',
  'reference/sdlc/pr.playbook/pr-opening.integration.test.ts',
  'reference/sdlc/pr.playbook/pr.playbook.test.ts',
  'reference/sdlc/review.playbook/review.playbook.test.ts',
  'src/call-continuation.integration.test.ts',
  'src/cligent-release-capabilities.test.ts',
  'src/compact-link-definition.test.ts',
  'src/fsm-scaffolding.test.ts',
  'src/link-materialization-labelled.test.ts',
  'src/link-materialization.test.ts',
  'src/live-acceptance-runner.test.ts',
  'src/package-surface.test.ts',
  'src/xstate-playbook-runtime.test.ts',
];

export default mergeConfig(base, { test: { exclude: fullChecksOnly } });
