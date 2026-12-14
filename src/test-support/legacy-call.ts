// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';

// Independent recovery-2 expectation for the random ids in saved jobs.
// Apply the UUIDv5 version and variant to the hex digest (RFC 9562).
export function expectedLegacyCallId(sessionId: string, stateId: string, prefix: number, stepId?: string) {
  const hash = createHash('sha1')
    .update(Buffer.from('3ee0269acaa84854b4fbaa9ec0b01c49', 'hex'))
    .update(JSON.stringify([sessionId, stateId, prefix, stepId ?? null]))
    .digest('hex');
  const variant = '89ab'[parseInt(hash[16]!, 16) & 3];
  return [hash.slice(0, 8), hash.slice(8, 12), '5' + hash.slice(13, 16),
    variant + hash.slice(17, 20), hash.slice(20, 32)].join('-');
}
