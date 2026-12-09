// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';

// Let the test worker receive runner messages while the Git and gh subprocesses run.
export function runScript(command: string, cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<{ status: number | null, stdout: string, stderr: string }>((resolve, reject) => {
    execFile('sh', ['-c', command], { cwd, env, encoding: 'utf8', timeout: 15_000 }, (error, stdout, stderr) => {
      if (!error) resolve({ status: 0, stdout, stderr });
      else if (typeof error.code === 'number') resolve({ status: error.code, stdout, stderr });
      else if (error.signal && !error.killed) resolve({ status: null, stdout, stderr });
      else reject(error);
    });
  });
}
