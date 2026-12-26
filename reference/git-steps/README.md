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
| `committed.sh` | `'<before>'` | the work since that observation is committed, as below | the commit at HEAD |

`'<before>'` stands for the line `observe.sh` printed, bound as one single-quoted word and assigned on the first line of the text.
A text that refuses prints its reason instead and does not exit with 0.
`observe.sh` and `committed.sh` print every reason at once, with what Git itself said, whole on standard error.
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

It refuses where there is no worktree or no commit at HEAD, and where `git add --all` fails, as on a file it cannot read, a repository without a commit standing in the worktree, or a new file outside a sparse checkout.

## The check

`committed.sh` passes when all of these hold:

- HEAD is another commit than before the work and descends from it, on whatever branch.
- No file is uncommitted, except one that was uncommitted before the work and is unchanged since.
- Every file that was uncommitted before the work is as it was then, or HEAD holds of it something else than the commit before the work held.

The last one is what keeps a change of Boss's own: work that stashes, resets, cleans away, moves or deletes it is refused as `Lost: <file>`, with the command that brings it back from the observation.
The check passes once the change is back, from there or from where the work put it.
Commits after which HEAD holds the file otherwise are taken as building on the change; whether the change is still in it is for review.
Commits that change the file and change it back count as none.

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
- Work cannot drop, move or delete a file's earlier change unless its commits change what HEAD holds of that file, also where Boss asked for it: he drops it himself before the run.
- A file from before the work that the work makes Git ignore passes while it exists.
  Its content is not compared, so work that overwrites such a file and hides it by an ignore rule passes.
- A fix in REVIEW builds on the commit at HEAD when Coder begins, whether or not that is the commit the round judged.
  The round after the fix judges the new commit whole.
- The observation is held by no ref.
  Git keeps such objects for two weeks by default (`gc.pruneExpire`); a check asked later may find it gone and then refuses, and the work is started anew on the commits already made.
- The texts use the repository of the folder, and a player follows Git's environment.
  Where `GIT_DIR` or the like names another repository, the work is committed there and `committed.sh` refuses.
- Under `core.splitIndex` a run leaves a shared index file in the repository, which Git removes in time.
- What `git add --all` does not take in is not seen: ignored files, empty folders, what a folder that cannot be read holds, and what the repository's settings and filters keep from Git, such as a mode under `core.fileMode=false`.
- Of a submodule or nested repository only its commit is compared, not its own uncommitted changes.
- Whoever changed the folder since the observation, the change counts as the work's: Boss's own edit during the work is refused as left uncommitted, and his own removal of an earlier change as lost.
- A commit that was there before the work, and that the work only came to by a switch of branch, a fast-forward or a pull, counts as the work's, and so does an empty commit.
  No work is lost by it; whether the commits are the work asked for is for review.
- Where history was cut short since, as `git fetch --depth` does, `committed.sh` refuses.
- On native Windows the suite below leaves out modes, links, files that cannot be read and names that Windows refuses.

`src/git-steps.integration.test.ts` runs the texts on real repositories, and REVIEW's copy from an installed package whose process ends in the middle of the work.
The full checks also run it on native Windows.

```sh
npx --no-install vitest run src/git-steps.integration.test.ts
```
