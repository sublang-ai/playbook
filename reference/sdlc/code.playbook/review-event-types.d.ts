// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

interface ReviewRevision {
  readonly evaluatedRevision: string;
}

interface ReviewSource extends ReviewRevision {
  readonly reviewerOutput: string;
}

export type ReviewEventFields = {
  'design-open': ReviewSource;
  'implementation-open': ReviewSource;
  blocked: ReviewSource;
  'design-verified': {
    readonly firstImplementationCommit: string;
    readonly finalEvaluatedRevision: string;
  };
  'pr-recorded': ReviewRevision & {
    readonly pullRequestUrl: string;
    readonly publishedHead: string;
  };
  'local-due': ReviewRevision;
  'local-recorded': ReviewRevision;
};

export type ReviewEventKind = keyof ReviewEventFields;

export interface ReviewEventIdentity {
  readonly sourceReviewId: string;
  readonly kind: ReviewEventKind;
  readonly producerId: string;
}

export type ReviewEvent = {
  [Kind in ReviewEventKind]: ReviewEventIdentity & { readonly kind: Kind } & ReviewEventFields[Kind];
}[ReviewEventKind];
