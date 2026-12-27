<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-128: Git belongs to the playbooks that need it

## Status

Accepted (2026-12-24); revised (2026-12-25).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-009](009-generic-playbook-cli-and-registry.md), [DR-011](011-composable-playbook-execution.md), [DR-016](016-script-actors.md), [DR-022](022-runtime-compatibility-contract.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-031](031-shared-captain-session-front-ends.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-035](035-truthful-terminal-meaning.md), [DR-036](036-coherent-abort-settlement.md), [DR-037](037-terminal-result-meaning.md), [DR-038](038-universal-run-resumption.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-044](044-dev-planning-workflow.md), [DR-049](049-portable-session-contract.md), [DR-050](050-pull-request-delivery.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-066](066-a-playbook-states-its-own-output.md), [DR-067](067-parallel-proposals-through-the-shared-factory.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-087](087-leases-name-the-machine.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md), [DR-102](102-code-reviews-the-intent-once.md), [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md), [DR-108](108-compiled-gears-is-a-spec-package.md), [DR-111](111-a-session-is-a-manifest-and-a-replay-log.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md), [DR-116](116-end-to-end-development.md), [DR-117](117-close-a-delivered-run.md), [DR-118](118-review-at-the-round-bound.md), [DR-123](123-check-the-outcome-before-delivery.md).

## Context

Playbook compiles a procedure written in plain language into a workflow and runs it.
Nothing in that purpose is about Git.
Yet until this decision every step a player performed had to declare what it did to a Git repository, and the engine accepted no reply without a repository receipt.
A player that wrote a report file and committed nothing could not finish its step.
The `git` program had to be installed for a conversation that ran no playbook.
Retry, follow-up, recovery and the reports to Boss all rested on repository evidence.

The repository check is itself a procedure: note a starting point, let the player work, look again, compare, decide.
It runs inside the runtime, beside the authored workflow and out of its author's sight.
BRANCH and PR already perform much of their Git and GitHub work as their own script steps [DR-050](050-pull-request-delivery.md), [DR-122](122-pr-follows-github.md).

## Decision

### The runtime

- **The language, the compiler definitions, the engine and the shared host know nothing of a repository.**
  A player's step declares no repository outcome.
  The runtime makes no observation, keeps no receipt, takes no claim and reports no repository fact.
  Launching and running need no `git` program.
  The host gives every step the session's working directory, whatever the process's own.
  One word of Git stays in the host's files: the first settings file lets a Codex player write `.git`, for the default playbooks.
  It is a starting value that the user owns, and the runtime does not read it.
- **The runtime answers for what it ran, not for what that changed.**
  It knows which steps and exchanges started, which replies it saved and which results it accepted, each saved before the next act [DR-073](073-durable-step-progress.md).
  From that record alone it decides what may happen without Boss:

  | Act | Allowed by itself |
  | --- | --- |
  | Use an accepted result, or judge a saved reply again | Always: neither calls the player |
  | Ask the same player to go on, in the same conversation, after a reply of its that was saved | Within today's bounds [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) |
  | Send a step's instruction after an exchange that ended with no saved reply, or to another conversation | Never: Boss chooses |
  | Run again a script step that had started and has no saved result | Never: Boss chooses |

  An exchange that Boss starts, by his words or by an action he selects, may go to a new conversation.
  A player's conversation is missing where its call already had an exchange and none is held; the first exchange of a call that holds none begins one.
  A step that has started nothing may start by itself.
  A step whose result was accepted before the run failed is not run again by itself.
  A step the Captain performs itself is held to the rows for a player's: it has tools, as nothing marks a step without them.
  A saved reply not yet judged is kept until it is judged or the player is called again, also past the end of its turn.
  Where its step has no saved place to go on from, as a member of a parallel group has none, it is kept with its turn, for the report alone.
- **What a player said is shown on the saved reply's own authority.**
  A report of a worker's reply needs no repository evidence.

### The script step

- **A Source can state a command to run and keep its output as a value of the workflow.**
  Such a step is run by the runtime in every compile, never left to a player; a compile that cannot make it so is refused [DR-016](016-script-actors.md).
- **The value is the step's complete standard output.**
  A step whose output cannot be read whole, or exceeds a stated bound, fails; a partial output never becomes a value.
  The value is kept with the step's saved result and is usable wherever a player's reply is.
  It is apart from the output recorded for diagnosis [DR-106](106-a-script-step-records-its-output.md), which for such a step records standard error alone.
- This is one of two means added to the language; the other is a Source's own declaration of delivery milestones [DR-117](117-close-a-delivered-run.md).
  With this one a playbook reads the facts it needs and keeps them across questions and restarts.

### The playbooks

- **A playbook that needs Git does its Git work in its own steps.**
  It observes and checks with script steps and routes on what they find.
  What counts as success is its own to state.
  Scripts that several playbooks share live with those playbooks as one canonical text, which every copy equals.

The rules below are those of the reference playbooks; another playbook states its own.

- **A reference playbook checks a fact about the repository where its result states that fact or its next step builds on it, and nowhere else.**
  A step told to change nothing is not checked.
- **A check looks at the folder as it is when it runs**, and compares it with the observation kept from before the work.
  Asked again on an unchanged folder it answers the same, and it passes once the folder is put right.
  So an ordinary retry is the way on, and Boss jumps into no script step.
- **An observation is new exactly when the route passes through the observing step.**
  An answer, a retry, a correction and a jump to a player's step keep it.
- **A check claims only what Git proves**: descent, equal content, and which paths changed.
  It compares one thing: the files as `git add --all` would stage them over HEAD, before the work and now.
  A file that was uncommitted before the work must be as it was then, or HEAD must hold of it something else than the commit before the work held: a file that is neither is refused as lost, whether its earlier change was dropped, moved, deleted, overwritten or changed further, and the reason gives the command that brings it back from the observation.
  Such a file is read as it is in the folder, also where Git has come to ignore it since.
  Whether commits that change such a file kept the earlier change is for review.
- **A refused check sends the player back once**, in a short step of its own that gives the reason and asks to put right what the run left, and nothing else.
  The player brings back what the reason calls lost, or commits it where the work builds on it, and removes only what it made itself; a file it did not make may be Boss's, so it stays and the check refuses again.
  Every later refusal parks the run as failed, and the failure gives the reason this refusal printed.
- **In REVIEW, Coder is given findings only at the commit under review, and a rebuttal is checked as a fix is.**
  The observation before a disposition compares the commit it reads at HEAD with the commit under review, before it reads any file, and parks the run where they differ, before Coder is called.
  The commit that is compared is the one the observation keeps, so a retry compares again.
  After a rebuttal of every finding, a shared command compares HEAD and every file with the observation and parks the run where anything differs; no correction follows.
- **Every stop of a reference playbook says why, in the failure itself.**
  A refused setup or observation parks the run with the reason its command printed, kept as that step's value.
  A reading of HEAD refuses for one reason, that Git can read no commit there, and the playbook's own words say so.
  The mark of such a stop is `runtime-defect`, the one code for a failure that a workflow's author wrote [DR-063](063-failures-explain-themselves.md).
- **The reference playbooks keep these guarantees by their own steps, and return what they return today:**

  | Rule | Holds for |
  | --- | --- |
  | Work that must be committed is accepted on one or more new commits after the revision observed before it, with nothing that Git sees uncommitted except what was uncommitted before it and is unchanged since | CODE and DECIDE, once before their review; a REVIEW fix that commits |
  | A file that was uncommitted before that work is as it was, or HEAD holds of it something else than the commit before the work held | The same checks |
  | Coder is first given findings only while HEAD is the commit under review | REVIEW, before each disposition |
  | After a rebuttal of every finding, HEAD and every file that Git did not ignore are as observed before it | REVIEW |
  | A revision a playbook returns or pins is read at HEAD by its own command, never taken from a report | REVIEW, BRANCH, PR, and the commit of all committed work |
  | A repository with no commit gets an empty first commit, with staged content kept | CODE, DECIDE |
  | An empty folder in no repository gets one; a folder that holds files and is in none is refused, and the refusal says to run `git init` | CODE, DECIDE |
  | An existing commit is required | BRANCH, REVIEW, PR |
  | `pr` is called only while the commit at HEAD is the one CODE returned as reviewed | DEV |

- **REVIEW takes the commit to review from HEAD once, when it starts, and gives it to every round.**
  After a fix the commit is the one that the check of the fix prints.
  A verdict is about the commit the round was given, whatever HEAD has become.
- **PR reads its candidate at HEAD before the opening and gives it to Coder**, who publishes that commit alone.
- **DEV compares HEAD with the reviewed commit by its own command, once, immediately before it calls PR**, and no player works between that command and PR's reading.
  So the candidate that PR reads is the commit that was reviewed.
  That this commit and no other is published still rests on PR: on its instruction to Coder at the opening, and on its later commands, which act on the commit they were given.
- **CODE and DECIDE make a repository only in an empty folder.**
  Release 22.0.0 made one in any folder outside a worktree.
  A first observation in a repository made around files would read every file of the folder and store a copy of each that Git does not ignore, a home folder's too, so whether that is the folder for the work, and what Git is to leave alone in it, is Boss's to say.
- **CODE, DECIDE, PR and DEV declare their delivery milestones in their own Sources** [DR-117](117-close-a-delivered-run.md); the compiler definitions state none for them.
  PR's opening milestones are identified by the pull request's address alone, since PR's own steps have confirmed nothing else by then.
- **Retired:** acceptance of a commit already present that the player's text names.
  A revision observed before the work and kept across a retry covers a commit made during the work.
  Work already in that revision no longer counts as committed by the run.
- **These playbooks assume they are the only writer in their worktree while they run.**
  Nothing enforces it.

## Consequences

- A playbook may leave files uncommitted, work where there is no Git, or use another tool, with no word about Git.
- The reason a run stopped, and what counts as success, can be read in the playbook.
- What a reference playbook returns, commits included, its own Source states [DR-066](066-a-playbook-states-its-own-output.md).
- A playbook guarantees only what its own steps check.
  What its commands do not see is [listed with the commands](../../reference/git-steps/README.md#limits).
  These are given up:

  | Given up | What it allowed the runtime to do |
  | --- | --- |
  | A look at the repository before a player continues after Boss's answer | Hold a call that kept a starting point when files changed during the wait |
  | A look between the exchanges of one step | Stop a player that rewrote its own commit or moved to another branch |
  | One claim per worktree | Keep the overlapping calls of cooperating sessions out of one worktree |
  | Going on within a turn on repository evidence | Send a failed exchange's instruction again by itself where the repository showed no change |
  | A new conversation begun by itself where a player's own is refused or missing | Go on with the step, also where the refusal proved that nothing had run; the run now stops for Boss |
  | A step run again by itself: a Captain's step with tools after an empty reply [DR-028](028-empty-ok-result-re-ask.md) or a failure, or a script step that had started and has no saved result | Get past a passing fault; the run now stops for Boss |
  | Correction within the same call | Tell a player that the repository contradicts its reply; the playbook routes back to it |
  | Commits listed for Boss by the shell | Report commits whatever the playbook says, also for a run that stopped midway; what a playbook established is in its result, and Boss reads it only where a milestone is declared [DR-117](117-close-a-delivered-run.md), so of a REVIEW run by itself, or of a CODE or DECIDE run that stopped midway, he reads no commit but one a player's report names |
  | Unresolved effects and their controls | Fence a run until Boss reconciled or abandoned a change of unknown origin |
  | Proof that a step told to change nothing changed nothing | Stop a Reviewer, proposer, namer, planner or inspector that wrote a file; now the next check of committed work finds it, where one follows. Coder's rebuttal in REVIEW is still checked |
  | Proof that a Reviewer's round left HEAD alone | Refuse the round; its verdict now names the commit the round was given. REVIEW starts no fix, and DEV stops a delivery, where HEAD is another commit; for a `pr` called by itself only PR's instruction to Coder keeps another from being published |
  | A check of each CODE phase | Find a missing commit at its phase, and tell which phase made which commit |
  | Knowing which step changed the folder | Name the player, and stop it before its question reached Boss |
  | A starting point renewed after Boss's answer | Take what Boss changed himself during the wait as there before the work; it now counts as the run's: the check refuses it until it is removed, or committed and so reviewed and returned as the run's work, or Boss ends the run and asks again |
  | The list of the changes already there | Give a committing player their paths, and tell Boss which of them a commit carried; a file of Boss's that a commit took in, as `git add --all` takes an untracked one, is now named only where the player's report or the review names it |
  | A look at what a commit did to a file that already had a change | Refuse a commit that deleted such a file; a commit that altered it passed then too. The check now takes any commit of the file as building on the change, and the earlier content [stays in the observation](../../reference/git-steps/README.md#limits) |
  | A repository made around files that are in none | Start CODE or DECIDE in a project not yet in Git, as release 22.0.0 allowed; Boss now runs `git init` there first, and a new, empty folder still needs nothing |
  | The state of the index | Refuse work that unstaged a change or lost content only the index held; the check reads files alone |

- An observation, and each check again, reads every file and stores in the repository the content of every changed or untracked one that is not ignored, however large; where setup has just made the repository, that is every such file of the folder.
- The check compares content.
  One that asked only for a new commit and no newly uncommitted path would be far shorter and store nothing, but it would accept work left uncommitted in a file that already had changes, and would leave no copy to bring a lost change back from.
  Asking for a clean folder at the start would be shorter still and store nothing, but no run could then begin beside Boss's uncommitted changes, which may be what the work builds on.
- CODE, DECIDE and REVIEW use the repository of their folder, whatever Git's environment names (`GIT_DIR` and the like); BRANCH, PR and the players follow the environment.
  Where these differ, the check of committed work refuses.
- Work cannot drop a change from before it, or move or delete a file that was untracked, unless its commits change what HEAD holds of that file, also where Boss asked for that: he drops or moves it himself before the run.
  A built file that was there untracked, and that the work builds again, is refused in the same way, also where the work makes Git ignore it: the work brings the earlier one back, or Boss lists such files in `.gitignore` before the run.
- A rebuttal in REVIEW that leaves anything changed, a file that a check made too, parks the run without a correction: Boss puts the folder back, or has Captain do it, and retries.
- A first refusal of a check of committed work goes to the player once whatever its reason, so a reason no player can mend, such as a file Git cannot read, costs one call before the run stops.
  A refused check of a rebuttal goes to no player.
- Git may remove what an observation stored, by default after two weeks, and with it the copy a lost change is brought back from.
  A run whose observation can no longer be read has no way on: Boss ends it and asks again.
- CODE, DECIDE and REVIEW each carry their own copy of the shared commands, which a test keeps equal.
  Mending a shared command means compiling and releasing all that carry it again.
- Linking chooses anew what a linked module declares by itself, such as `controlContextFields`, `unfinishedFinalStateIds`, `options`, `inputMapping` and `bossEvents`, so compiling a playbook again passes those of its committed linked module as link options, except where the change means to alter them.
- The change is breaking: a new artifact schema, artifacts compiled again, and the repository members gone from the public types, the session record, the failure causes and the controls.
  It lands as one switch: no version runs both contracts.
- The number of the session manifest is the whole promise of compatibility: a release restores what an earlier one saved under the current number, or changes the number.
  This change takes a new number: a session saved under the earlier one keeps its history and can be read, and cannot be continued, restored or adopted.
  Nothing writes to it, and whether it was settled or uncertain is no longer shown.
- After a lost position Boss can resume the run from before the interrupted turn and so repeat a step that had started; its report does not restate the milestones reached before that turn.
