<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Git steps

The Git work that several reference playbooks do in their own script steps ([DR-128](../../specs/decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
Each file is the canonical copy of one command text.
A playbook writes the text below the license lines in its Source.

A playbook that commits observes the folder before the work, keeps what that prints, and checks the folder once the work is said to be done.
The check looks at the folder as it is when it runs.
Asked again on an unchanged folder it answers the same, and it passes once the folder is put right.

| Text | Takes | Passes when | Prints |
| --- | --- | --- | --- |
| `setup.sh` | nothing | the folder is in a worktree that has a commit, made here where the folder was empty or the repository had no commit | the commit at HEAD |
| `observe.sh` | nothing | there is a commit and Git can stage the whole worktree | the observation |
| `observe-reviewed.sh` | `'<evaluated-revision>'` | the same, and HEAD is that commit | the observation |
| `committed.sh` | `'<before>'` | the work since that observation is committed, as below | the commit at HEAD |
| `unchanged.sh` | `'<before>'` | the folder is as that observation holds it, at the same commit | the commit at HEAD |

`'<before>'` stands for the line an observation printed and `'<evaluated-revision>'` for the commit under review, each bound as one single-quoted word and assigned on the first line of the text.
A text that refuses prints its reason instead and does not exit with 0.
`observe.sh`, `observe-reviewed.sh`, `committed.sh` and `unchanged.sh` print every reason at once, with what Git itself said, whole on standard error.
Of a reason over 8,000 bytes standard output carries the end alone, after `(and more)`; what puts the folder right is at its end.

The texts need `git` and a POSIX `sh` with its usual tools and `mktemp`.
They run in a folder of the worktree and act on the whole of it, whatever repository the environment names (`GIT_DIR` and the like).

## The observation

One line of two words, whatever the size of the worktree:

```text
<commit at HEAD> <tree of the files>
```

- The tree holds the files as `git add --all` would stage them over HEAD: tracked and untracked, without the ignored ones.
- The index is neither read nor changed: a temporary one is used, so every file is hashed on each run, through the filters the repository configures.
- Objects are written to the repository, among them the content of every changed or untracked file, however large.
  No ref holds them, so Git may remove them later, by default once they are two weeks old; `committed.sh` then refuses.

`observe-reviewed.sh` is `observe.sh` with one comparison: REVIEW observes with it before Coder is given findings, and it refuses, before it reads a file, unless the commit it read at HEAD is the commit under review.
The commit compared is the commit kept, and a retry of the step compares again.

An observation refuses where there is no worktree or no commit at HEAD, and where `git add --all` fails, as on a file it cannot read, a repository without a commit standing in the worktree, or a new file outside a sparse checkout.

## The check

`committed.sh` passes when all of these hold:

- HEAD is another commit than before the work and descends from it, on whatever branch.
- Every file that was uncommitted before the work is as it was then, or HEAD holds of it something else than the commit before the work held.
  A file that is neither is refused as `Lost: <file>`, with the command that brings it back from the observation.
- Every file that is uncommitted now was uncommitted before the work and is as it was.
  Another one is refused as lost, as above, or else as `Left uncommitted: <file>`.

The second one is what keeps a change of Boss's own: work that stashes, resets, cleans away, moves, deletes or overwrites it without committing the file is refused.
The check stages the folder over HEAD as the observation did, so what HEAD holds keeps its entry and its mode.
A file that was untracked at the observation is put under that first, and so is read as it is in the folder, also where Git has come to ignore it since.
The check passes once the file is as it was, brought back from the observation or from where the work put it, or once a commit of the work holds the file.
Commits after which HEAD holds the file otherwise are taken as building on the change; whether the change is still in it is for review.
Commits that change the file and change it back count as none.

## The unchanged folder

`unchanged.sh` is for a step that was to change nothing, as a rebuttal in REVIEW.
It passes when HEAD is the commit of the observation and every file is as the observation holds it.
It stages the folder as `committed.sh` does, so a file that was untracked at the observation is read also where Git has come to ignore it since, and a file of HEAD that was deleted at the observation is seen when it is back; a file that Git ignored at the observation and still ignores is not read.
It refuses each other file as `Changed: <file>`, with the command that brings back one that was there before, and a moved HEAD with both commits.

## Setup

- Where the branch has no commit, it makes an empty first one; what is staged stays staged.
- Where there is a commit, it changes nothing.
- Where no folder from this one up holds a `.git` and this folder is empty, it makes a repository in this folder.
- Where no folder from this one up holds a `.git` and this folder holds anything, a hidden file too, it makes none and says to run `git init`.
  The first observation there would store a copy of every file that Git does not ignore, so whether this is the folder for the work, and what Git is to leave alone in it, is Boss's to say.
- It also refuses where there is no `git` program, in a repository without a worktree, where Git cannot use the nearest `.git`, also when another repository further up would do, where the branch names a commit that cannot be read, and where Git has no identity to commit with.
  In the last case a repository made here stays, without a commit, and a later run goes on from there.

## Limits

- The index is not compared.
  Work that unstages a change passes, content that only the index held is not seen or kept, and files unmerged or added with intent only are taken as they stand.
  A file that was taken out of the index alone before the work, and that no rule ignores, is refused as left uncommitted once that is committed.
- A change from before the work is kept file by file, not line by line.
  Where the work's commits change what HEAD holds of the same file, the check passes, also when they left the earlier change out.
  The earlier content is then still in the observation: from the top folder of the worktree, `git --literal-pathspecs restore --source=<tree> --worktree -- <file>`, where `<tree>` is the second word of the observation, which the command recorded for the check binds as `before`.
- Work cannot drop, move, delete or change further a file's earlier change unless its commits change what HEAD holds of that file, also where Boss asked for it: he drops it himself before the run.
- A built file that was there, untracked, before the work and that the work builds again is refused as lost, also where the work makes Git ignore it.
  The work brings back the earlier one, or Boss lists such files in `.gitignore` before the run.
- An observation costs time and room with the size of what is uncommitted: a large untracked file is read whole and stored again in `.git` each time it has changed.
  A run started in a subfolder still covers the whole worktree.
- The observation is held by no ref.
  Git keeps such objects for two weeks by default (`gc.pruneExpire`); a check asked later may find it gone and then refuses, and the work is started anew on the commits already made.
- The texts use the repository of the folder, and a player follows Git's environment.
  Where `GIT_DIR` or the like names another repository, the work is committed there and `committed.sh` refuses.
- Under `core.splitIndex` a run leaves a shared index file in the repository, which Git removes in time.
- What `git add --all` does not take in is not seen: ignored files, empty folders, what a folder that cannot be read holds, and what the repository's settings and filters keep from Git, such as a mode under `core.fileMode=false`.
- Of a submodule or nested repository only its commit is compared, not its own uncommitted changes.
- Whoever changed the folder since the observation, the change counts as the work's: Boss's own new file during the work is refused as left uncommitted, and his own further edit or removal of an earlier change as lost.
- A commit that was there before the work, and that the work only came to by a switch of branch, a fast-forward or a pull, counts as the work's, and so does an empty commit.
  No work is lost by it; whether the commits are the work asked for is for review.
- Where history was cut short since, as `git fetch --depth` does, `committed.sh` refuses.
- On native Windows the suite below leaves out modes, links, files that cannot be read and names that Windows refuses.

`src/git-steps.integration.test.ts` runs the texts on real repositories, and REVIEW's copy from an installed package whose process ends in the middle of the work.
One of its tests takes every kind of path against both checks: tracked or not, ignored or not before and after the work, changed, removed, moved, become a folder, a link or executable, committed or not.
The full checks also run it on native Windows.

```sh
npx --no-install vitest run src/git-steps.integration.test.ts
```
