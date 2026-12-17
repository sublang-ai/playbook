<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# git: Git Workflow

## Intent

This package lets contributors and maintainers create auditable project commits with consistent messages and AI attribution.
It owns commit preparation, message conventions and the shared check for AI attribution and session metadata.
It is project-local.

## External Behavior

### git-1

When a contributor or maintainer asks the commit workflow to prepare a commit, the commit preparation shall report the configured `user.name` and `user.email` or identify each missing value and create no commit until both are configured.

### git-2

When writing a commit message subject, the commit message shall use `<type>(<scope>)<!>: <subject>` format, where `<scope>` is optional, `!` is included for breaking changes, `<type>` is one of `feat|fix|docs|style|refactor|test|ci|build|perf|chore`, and `<subject>` is imperative, <=50 chars, with no trailing period.

### git-3

Where a commit message includes a body, when writing the body, the commit body shall explain what and why rather than how, wrap at 72 chars, and use bullets if clearer.

### git-4

When AI assists in coding or authoring, the commit message shall credit each AI contributor in Git's final contiguous trailer block as `Co-authored-by: <model> (<role>) <cligent@sublang.ai>`:

- Use the actual versioned model name and one role from `coder`, `reviewer` and `maintainer`.
- For GPT-6, name the specific model, such as `GPT-6.3 Astra`. A bare family name is invalid even with a bracketed suffix.
- The model name starts with an ASCII letter, contains a digit before any bracketed variant suffix and otherwise uses letters, digits, dots, hyphens, underscores and single spaces between words.
- Settings and placeholders such as `default` and role-only credits are invalid.
- Ordinary human co-authors and other Git trailers are permitted.

### git-5

Where a commit realizes a recorded intent, the commit message shall reference the intent record by its bare ID in the `IR-<N>` form, in the subject or body.

### git-7

A commit message shall keep AI attribution exclusively in the required credit trailers [[git-4](#git-4)], omitting standalone AI attribution footers, agent session metadata and any occurrence of `Claude-Session`.

### git-8

A commit message shall contain no agent session link anywhere in its subject, body or trailers, using these recognition rules:

- Match HTTP(S) links to `claude.ai` or `claude.com` on `/code/`, `/chat/` or `/share/`, to `chatgpt.com` or `chat.openai.com` on `/codex/`, `/c/` or `/share/`, including subdomains, and links starting with `codex://threads/`.
- Match case-insensitively and require a nonempty first path segment after the prefix.

### git-9

When invoked as `node scripts/artifact-policy.mjs commit-range <base> <head>`, the shared policy shall check the final message of every commit reachable from the head and excluded from the base, including through merge parents, for permitted AI credits [[git-4](#git-4)], attribution footers and session metadata [[git-7](#git-7)] and links [[git-8](#git-8)], without contacting GitHub:

- Pass a clean or empty range.
- Report offending commits and their violations and fail if any violate the policy.
- Fail if either revision cannot be resolved, history is shallow or Git fails.

## Verification

### git-6

When a prepared commit is audited, the audit shall assert the commit follows this package's conventions:

- The commit records the configured identity [[git-1](#git-1)] and the subject follows the prescribed format [[git-2](#git-2)].
- Any body explains what and why, wrapped at 72 chars [[git-3](#git-3)].
- An AI-assisted commit credits every AI contributor with its actual versioned model and role [[git-4](#git-4)] and omits AI footers, session metadata [[git-7](#git-7)] and agent session links [[git-8](#git-8)].
- A commit realizing a recorded intent references the intent record's ID [[git-5](#git-5)].

### git-10

When the integration test runs the shared policy over commits in a temporary Git repository, it shall assert that a specific model credit alongside ordinary Git trailers passes [[git-4](#git-4)], that a placeholder and a session field on separate merge parents are both detected [[git-4](#git-4)] [[git-7](#git-7)], and that violations confined to the base are ignored in clean and empty ranges [[git-9](#git-9)].
