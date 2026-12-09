// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { owedReviewEvents, type ReviewEvent, type ReviewEventIdentity, type validateReviewState } from './review-events.js';

type Source = Extract<ReviewEvent, { kind: 'design-open' | 'implementation-open' | 'blocked' }>;
type LocalRecording = Extract<ReviewEvent, { kind: 'local-recorded' }>;

interface ReviewReport {
  readonly lines: readonly string[];
  readonly localRecorded: readonly LocalRecording[];
  readonly reported: readonly ReviewEventIdentity[];
}

/** Keep every value reversible without letting it start a line, tag, or code fence. */
function quote(text: string): string {
  return JSON.stringify(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029<>&`]/gu, (character) =>
    character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
  );
}

function describe(event: Exclude<ReviewEvent, { kind: 'local-due' }>, source: Source): string {
  const review = `review at ${source.evaluatedRevision} (exchange ${source.sourceReviewId})`;
  switch (event.kind) {
    case 'design-open':
      return `The design ${review} assigned the remaining corrections to CODE's first implementation task.`;
    case 'implementation-open':
      return `The implementation ${review} left an open follow-up for delivery to record.`;
    case 'blocked':
      return `Findings from the ${review} blocked the next step.`;
    case 'design-verified':
      return `CODE verified the corrections from the design ${review} in its first implementation commit ${event.firstImplementationCommit}. The independent review checked revision ${event.finalEvaluatedRevision}.`;
    case 'pr-recorded':
      return `The PR description at ${quote(event.pullRequestUrl)} recorded the open follow-up from the implementation ${review} at published head ${event.publishedHead}. The implementation corrections remain open.`;
    case 'local-recorded':
      return `This Boss reply records the local follow-up from the implementation ${review}. The implementation corrections remain open.`;
  }
}

/** Project the reply and the corresponding changes to apply only on settlement. */
export function projectReviewReport(state: ReturnType<typeof validateReviewState>): ReviewReport {
  const owed = owedReviewEvents(state.reviewEvents, state.reportedReviewEvents);
  const lines: string[] = [];
  const localRecorded: LocalRecording[] = [];
  const reported: ReviewEventIdentity[] = [];
  if (owed.length === 0) return { lines, localRecorded, reported };

  const sources = new Map<string, Source>();
  for (const event of state.reviewEvents) {
    if ('reviewerOutput' in event) sources.set(event.sourceReviewId, event);
  }

  lines.push('Review findings');
  const quoted = new Set<string>();
  for (const event of owed) {
    const { sourceReviewId, producerId } = event;
    const source = sources.get(sourceReviewId);
    if (source === undefined) throw new TypeError('A review disposition requires its accepted source report');

    const reportable = event.kind === 'local-due' ? { ...event, kind: 'local-recorded' as const } : event;
    if (event.kind === 'local-due') localRecorded.push({ ...event, kind: 'local-recorded' });
    reported.push({ sourceReviewId, kind: reportable.kind, producerId });
    lines.push(describe(reportable, source));
    if (!quoted.has(sourceReviewId)) {
      lines.push(`Reviewer (exchange ${sourceReviewId}) reported ${quote(source.reviewerOutput)}`);
      quoted.add(sourceReviewId);
    }
  }
  return { lines, localRecorded, reported };
}
