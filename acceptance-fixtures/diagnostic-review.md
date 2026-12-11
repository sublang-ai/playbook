<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Diagnostic review

Roles:

- Recorder

The caller supplies a review request as `<review-request>`.

At the start, Captain shall call playbook `review`:

> <review-request>

When the verdict from `review` is `clean` or `ready-with-findings`, Captain shall prompt Recorder:

> Acknowledge that the assessment allows the proposed use. Do not edit the repository.

After Recorder acknowledges approval, the workflow shall terminate successfully with `{ status: 'approved' }`. Its terminal description shall be “The assessment permits the proposed use.”

For a returned `blocked` verdict, the workflow shall terminate successfully with `{ status: 'diagnosis', evaluatedRevision, reviewerOutput }`. Its terminal description shall be “The assessment was retained for diagnosis.” The result shall carry `review`'s exact `evaluatedRevision` and complete `reviewerOutput`.

If the `review` call fails or is aborted, the workflow shall terminate as a failure with `{ status: 'review-failed' }`. Its terminal description shall be “No assessment was obtained.”
