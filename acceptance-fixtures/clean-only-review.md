<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Clean-only review

Roles:

- Recorder

The caller supplies a review request as `<review-request>`.

At the start, Captain shall call playbook `review`:

> <review-request>

When the verdict from `review` is `clean`, Captain shall prompt Recorder:

> Acknowledge that the assessment allows the proposed use. Do not edit the repository.

After Recorder acknowledges approval, the workflow shall terminate successfully with `{ status: 'approved' }`. Its terminal description shall be “The assessment permits the proposed use.”

For a returned `ready-with-findings` or `blocked` verdict, the workflow shall terminate as a failure with `{ status: 'refused' }`. Its terminal description shall be “The assessment does not permit the proposed use.”

If the `review` call fails or is aborted, the workflow shall terminate as a failure with `{ status: 'review-failed' }`. Its terminal description shall be “No assessment was obtained.”
