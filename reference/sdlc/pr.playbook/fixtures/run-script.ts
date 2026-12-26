// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';

/** The command as the engine runs it: each value replaces its placeholder as one quoted word. */
export function boundCommand({ command, values }: {
  readonly command: string; readonly values: Readonly<Record<string, string | undefined>>;
}): string {
  return command.replace(/'<([A-Za-z][A-Za-z0-9-]*)>'/g, (_placeholder, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${name} has no value`);
    return `'${value.replaceAll("'", `'\\''`)}'`;
  });
}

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
