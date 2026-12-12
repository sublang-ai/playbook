<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# git: Git Workflow

## Intent

This package lets contributors and maintainers create auditable project commits with consistent messages and AI attribution.
It owns commit preparation, message conventions and the check for prohibited credits, trailers and session links.
It is project-local.

## External Behavior

### git-1

When a contributor or maintainer asks the commit workflow to prepare a commit, the commit preparation shall report the configured `user.name` and `user.email` or identify each missing value and create no commit until both are configured.

### git-2

When writing a commit message subject, the commit message shall use `<type>(<scope>)<!>: <subject>` format, where `<scope>` is optional, `!` is included for breaking changes, `<type>` is one of `feat|fix|docs|style|refactor|test|ci|build|perf|chore`, and `<subject>` is imperative, <=50 chars, with no trailing period.

### git-3

Where a commit message includes a body, when writing the body, the commit body shall explain what and why rather than how, wrap at 72 chars, and use bullets if clearer.

### git-4

When AI assists in coding or authoring, the commit message shall credit each contributor by role (`coder`, `reviewer` or `maintainer`) under these rules:

- Known versioned model — `Co-authored-by: <model> (<role>) <cligent@sublang.ai>` with the actual model name.
- Otherwise — `Co-authored-by: <role> <cligent@sublang.ai>`.
- Every line beginning with `Co-authored-by` anywhere in the message matches one form exactly. Case and leading whitespace are ignored only when finding candidate lines.
- The model name starts with an ASCII letter, contains a digit and uses only ASCII letters, digits, dots, hyphens, underscores and single spaces between words. An optional bracketed alphanumeric suffix such as `[1m]` does not supply the required digit.
- Settings, aliases, adapter names, guesses and placeholders such as `default`, `inherit`, `fable`, `opus`, `sonnet`, `codex`, `claude` and `unknown` are invalid in any letter case.

### git-5

Where a commit realizes a recorded intent, the commit message shall reference the intent record by its bare ID in the `IR-<N>` form, in the subject or body.

### git-7

A commit message shall contain no trailers other than single-line co-author credits [[git-4](#git-4)] under these parsing rules:

- Git identifies trailers with `:` as the sole separator, regardless of local configuration.
- On a two-parent merge with subject `Merge pull request #<number> from <source>`, a lone body line beginning with a commit type [[git-2](#git-2)] followed by `:` is the pull-request title and is excluded from trailer parsing.

### git-8

A commit message shall contain no link to an agent session anywhere in the subject, body or trailers.
The check shall flag only these URL forms, matched case-insensitively even in prose, with a nonempty path segment immediately after the listed prefix:

- HTTP(S) on `claude.ai` or its subdomains with path prefix `/code/`, `/chat/` or `/share/`.
- HTTP(S) on `chatgpt.com`, `chat.openai.com` or their subdomains with path prefix `/codex/`, `/c/` or `/share/`.
- `codex://threads/`.

### git-9

When given a base and a head, `scripts/check-commit-messages.sh <base> <head>` shall use only Bash 3.2 or later and Git to check every commit reachable from the head but unreachable from the base, including merges:

- Check only credit line syntax [[git-4](#git-4)], allowed trailers [[git-7](#git-7)] and session links [[git-8](#git-8)].
- Report each violation on standard error with the commit hash and offending line, then exit 1.
- Exit 0 for a clean or empty range.
- On an unresolved revision, shallow history or Git failure, report the error on standard error and exit 2.

## Verification

### git-6

When a prepared commit is audited, the audit shall assert the commit follows this package's conventions:

- The commit records the configured `user.name` and `user.email` [[git-1](#git-1)].
- The subject line follows the `<type>(<scope>)<!>: <subject>` format [[git-2](#git-2)].
- Any body explains what and why, wrapped at 72 chars [[git-3](#git-3)].
- An AI-assisted commit credits each contributor with a known model and role or the role alone, rejecting placeholder models [[git-4](#git-4)].
- The only trailers are co-author credits [[git-7](#git-7)].
- No part of the message links to an agent session [[git-8](#git-8)].
- A commit realizing a recorded intent references the intent record's ID [[git-5](#git-5)].

### git-10

When the integration test runs the check over commits in a temporary Git repository, it shall assert these outcomes:

- Messages with no credits or with multiple lawful credits, including `gpt-6.3-astra`, `Claude Fable 5.2`, `Claude-Opus-4.8[1m]` and a role alone, pass [[git-4](#git-4)].
- Each listed setting, alias or placeholder, `opus[1m]`, a wrong role or address and malformed credits even outside the trailer block fail [[git-4](#git-4)].
- Prose containing colons and a GitHub merge whose title begins with `feat:` pass, while `Signed-off-by`, `Claude-Session` and an extra trailer on a merge fail even with a different configured trailer separator [[git-7](#git-7)].
- Each recognized session link form fails, covering subjects, prose, trailers and merge titles [[git-8](#git-8)].
- Ordinary links pass, including bare route prefixes, repository links containing `/session/` or `/sessions/` and documentation links with a `session`, `session_id` or `sessionId` query parameter [[git-8](#git-8)].
- A range with two bad commits, one reachable only through a second parent, reports every offending hash and line on standard error and exits 1 [[git-9](#git-9)].
- Clean and empty ranges exit 0 even with violations in the base history, while missing revisions and shallow history produce diagnostics and exit 2 [[git-9](#git-9)].
