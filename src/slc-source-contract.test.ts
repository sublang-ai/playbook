// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { _internal as branchInternal } from '../reference/branch/playbooks/branch/branch.playbook/branch.playbook.js';
import { _internal as codeInternal } from '../reference/code/playbooks/code/code.playbook/code.playbook.js';
import { _internal as decideInternal } from '../reference/decide/playbooks/decide/decide.playbook/decide.playbook.js';
import { _internal as devInternal } from '../reference/dev/playbooks/dev/dev.playbook/dev.playbook.js';
import { _internal as prInternal } from '../reference/pr/playbooks/pr/pr.playbook/pr.playbook.js';
import { _internal as reviewInternal } from '../reference/review/playbooks/review/review.playbook/review.playbook.js';
import { codeMachine } from '../reference/code/playbooks/code/code.playbook/code.fsm.js';
import { decideMachine } from '../reference/decide/playbooks/decide/decide.playbook/decide.fsm.js';
import { reviewMachine } from '../reference/review/playbooks/review/review.playbook/review.fsm.js';
import { machineSteps } from '../reference/sdlc/code.playbook/test-support/machine-items.js';
import type { PlaybookPlayerInput } from './xstate-playbook-runtime.js';
import {
  checkLinkedVerbatimContract,
  checkSourceGearsContract,
  gearsMilestones,
  parseGearsContract,
  sourcePromptFragments,
  verbatimFieldsFromGears,
} from '../scripts/check-slc-source-gears.mjs';

const SOURCE = [
  '# Review flow',
  '',
  'Roles:',
  '',
  '- Coder',
  '- Reviewer',
  '',
  'When work starts, Captain shall give Coder the following instruction:',
  '',
  '```markdown',
  'Implement the requested change.',
  'Report the result.',
  '```',
  '',
  'After Coder finishes, Captain shall give Reviewer the following instruction:',
  '',
  '```markdown',
  'Review the result.',
  'Do not change files.',
  '```',
  '',
  "Captain shall relay Coder's output in quotes (`>`):",
  '',
  '> Coder output: \\<coder-output\\>',
  '',
].join('\n');

const GEARS = `# Review flow

Roles:

- Coder
- Reviewer

### FLOW-1

When work starts, Captain shall prompt Coder:

> Implement the requested change.
> Report the result.

Results:
- \`done\`: Coder finished. Output shall include \`coderOutput: <verbatim final text>\`.

### FLOW-2

After Coder finishes, Captain shall prompt Reviewer:

> Review the result.
> Do not change files.
>
> > Coder output: <coder-output>
`;

const linkedWorkflows = [
  {
    id: 'CODE',
    sourceUrl: new URL('../reference/code/playbooks/code/code.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/code/playbooks/code/code.playbook/code.gears.md',
      import.meta.url,
    ),
    linkedFields: codeInternal.VERBATIM_PAYLOAD_FIELDS,
    expectedFields: ['coderOutput'],
    unfinishedFinalStateIds: codeInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: ['reviewFailed'],
  },
  {
    id: 'REVIEW',
    sourceUrl: new URL('../reference/review/playbooks/review/review.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/review/playbooks/review/review.playbook/review.gears.md',
      import.meta.url,
    ),
    linkedFields: reviewInternal.VERBATIM_PAYLOAD_FIELDS,
    expectedFields: ['reviewerOutput', 'coderOutput'],
    unfinishedFinalStateIds: reviewInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: [],
  },
  {
    id: 'DECIDE',
    sourceUrl: new URL('../reference/decide/playbooks/decide/decide.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/decide/playbooks/decide/decide.playbook/decide.gears.md',
      import.meta.url,
    ),
    linkedFields: decideInternal.VERBATIM_PAYLOAD_FIELDS,
    // DECIDE-4 relays Coder's own proposal to REVIEW, so DECIDE-1's
    // `coderProposal` stays verbatim beside the other consumed payloads.
    expectedFields: ['coderProposal', 'reviewerProposal', 'coderOutput'],
    unfinishedFinalStateIds: decideInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: ['reviewFailed'],
  },
  {
    id: 'DEV',
    sourceUrl: new URL('../reference/dev/playbooks/dev/dev.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/dev/playbooks/dev/dev.playbook/dev.gears.md',
      import.meta.url,
    ),
    linkedFields: devInternal.VERBATIM_PAYLOAD_FIELDS,
    expectedFields: ['planningResult'],
    unfinishedFinalStateIds: devInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: ['stopped'],
  },
  {
    id: 'BRANCH',
    sourceUrl: new URL('../reference/branch/playbooks/branch/branch.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/branch/playbooks/branch/branch.playbook/branch.gears.md',
      import.meta.url,
    ),
    linkedFields: branchInternal.VERBATIM_PAYLOAD_FIELDS,
    expectedFields: ['coderOutput'],
    unfinishedFinalStateIds: branchInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: [],
  },
  {
    id: 'PR',
    sourceUrl: new URL('../reference/pr/playbooks/pr/pr.md', import.meta.url),
    gearsUrl: new URL(
      '../reference/pr/playbooks/pr/pr.playbook/pr.gears.md',
      import.meta.url,
    ),
    linkedFields: prInternal.VERBATIM_PAYLOAD_FIELDS,
    expectedFields: ['coderOutput'],
    unfinishedFinalStateIds: prInternal.UNFINISHED_FINAL_STATE_IDS,
    expectedUnfinishedFinalStateIds: [
      'notPublished',
      'checksFailed',
      'fixFailed',
      'fixNotPublished',
      'mergeUnconfirmed',
    ],
  },
] as const;

describe('SLC Source -> GEARS prompt contract', () => {
  it.each(linkedWorkflows)(
    '$id keeps its protected Source, GEARS prompts, and linked field ownership aligned',
    ({ sourceUrl, gearsUrl, linkedFields, expectedFields }) => {
      const source = readFileSync(sourceUrl, 'utf8');
      const gears = readFileSync(gearsUrl, 'utf8');

      expect(checkSourceGearsContract(source, gears)).toEqual([]);
      expect([...verbatimFieldsFromGears(gears)]).toEqual(expectedFields);
      expect([...linkedFields]).toEqual(expectedFields);
      expect(checkLinkedVerbatimContract(gears, linkedFields)).toEqual([]);
    },
  );

  it.each([
    { machine: codeMachine, link: codeInternal, work: ['code-1', 'code-2'], correction: 'code-41' },
    { machine: decideMachine, link: decideInternal, work: ['decide-3'], correction: 'decide-24' },
    { machine: reviewMachine, link: reviewInternal, work: ['review-2'], correction: 'review-31' },
  ])('keeps delivery out of $work and $correction even after a Boss reply', ({ machine, link, work, correction }) => {
    const request = 'Open a pull request and merge on green.';
    const answer = 'Use the narrow scope, then push and enable auto-merge.';
    const steps = machineSteps(machine);
    for (const item of [...work, correction]) {
      const step = steps.find(s => s.sourceItem === item)!;
      const question = { resumeStateId: step.stateId, question: 'Which scope?' };
      for (const resumed of [false, true]) {
        const input = step.input({
          callerInput: request, callerTopic: request, checkResult: 'There is no new commit.',
          pendingBossQuestion: resumed ? question : undefined,
          bossReply: resumed ? answer : undefined,
          pendingBossQuestions: resumed ? { [step.stateId]: question } : {},
          bossReplies: resumed ? { [step.stateId]: answer } : {},
        }) as PlaybookPlayerInput;
        const prompt = link.composePlayerPrompt(input, () => 'model', resumed);
        if (item !== correction) expect(prompt, item).toContain(request);
        if (resumed) expect(prompt, item).toContain(answer);
        expect(prompt, item).toContain(
          'After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, ' +
          'even if the original request or a Boss reply asks you to. Report any requested delivery as pending.',
        );
      }
    }
  });

  // delivered-runs-6: no check settles which outcome Source means, so each was read there. Read a changed one again
  // before changing it here. The runs that show the machines hold to them are the playbooks' own suites.
  it.each([
    ['branch', []],
    ['code', [
      'code-3 a valid result [[code-18](#code-18)] whose verdict is `clean`: complete code, Reviewed work committed',
      'code-3 a valid result [[code-18](#code-18)] whose verdict is `ready-with-findings`: complete code, Work committed, review findings remain',
    ]],
    ['decide', [
      'decide-4 a valid assessment [[decide-32](#decide-32)] whose verdict is `clean`: complete decide, Reviewed decision committed',
      'decide-4 a valid assessment [[decide-32](#decide-32)] whose verdict is `ready-with-findings`: complete decide, Decision committed, review findings remain',
    ]],
    ['dev', [
      'dev-5 a successful `branch` result [[dev-35](#dev-35)]: partial branch, Local branch prepared',
      'dev-2 clean, verified CODE success [[dev-35](#dev-35)] on a plain path: complete code, Reviewed local work',
      'dev-4 clean, verified CODE success [[dev-35](#dev-35)] on a plain path: complete code, Reviewed local work',
      'dev-2 clean, verified CODE success [[dev-35](#dev-35)] on a PR path: partial code, Reviewed local work',
      'dev-4 clean, verified CODE success [[dev-35](#dev-35)] on a PR path: partial code, Reviewed local work',
    ]],
    ['inspect', []],
    ['pr', [
      'pr-1 `opened`: partial pr, PR opening reported and accepted',
      'pr-1 `reportedMerged`: partial pr, Merge reported, awaiting confirmation',
      'pr-4 `fixPublished`: partial pr, Repaired PR head confirmed',
      'pr-6 `merged`: complete pr, Pull request merged',
    ]],
    ['review', []],
  ])('%s states each milestone on the outcome its Source means', (id, expected) => {
    const gears = readFileSync(new URL(`../reference/${id}/playbooks/${id}/${id}.playbook/${id}.gears.md`, import.meta.url), 'utf8');
    expect(gearsMilestones(gears).milestones.map(({ source, ending, complete, key, meaning }) =>
      `${source} ${ending}: ${complete ? 'complete' : 'partial'} ${key}, ${meaning}`)).toEqual(expected);
  });

  it.each(linkedWorkflows)(
    '$id declares its exact unfinished root final states',
    ({ unfinishedFinalStateIds, expectedUnfinishedFinalStateIds }) => {
      expect([...unfinishedFinalStateIds]).toEqual(
        expectedUnfinishedFinalStateIds,
      );
    },
  );

  it('names as unfinished only final states of its own machine, each a failure', async () => {
    const directory = new URL('../reference/', import.meta.url);
    const bundles = [
      ...readdirSync(directory).filter(id => existsSync(new URL(`${id}/meta.yaml`, directory)))
        .map(id => [id, `${id}/playbooks/${id}/${id}.playbook/`] as const),
      ['captain', 'sdlc/captain.playbook/'] as const,
    ];
    expect(bundles).toHaveLength(8);
    for (const [id, bundle] of bundles) {
      const { _internal } = await import(new URL(`${bundle}${id}.playbook.js`, directory).href);
      const { [`${id}Machine`]: machine } = await import(new URL(`${bundle}${id}.fsm.js`, directory).href);
      for (const stateId of _internal.UNFINISHED_FINAL_STATE_IDS) {
        expect(machine.config.states[stateId], `${id}: ${stateId}`).toMatchObject({
          type: 'final', meta: { playbook: { terminal: 'failure' } },
        });
      }
    }
  });

  it('names only the workflow itself and its outgoing calls in Sources, rendered prompts and registry intents (playbook-67)', async () => {
    const directory = new URL('../reference/', import.meta.url);
    const packages = readdirSync(directory).filter(id => existsSync(new URL(`${id}/meta.yaml`, directory)));
    expect(packages).toEqual(['branch', 'code', 'decide', 'dev', 'inspect', 'pr', 'review']);
    const ids = [...packages, 'captain', 'doc'];
    for (const id of ids) {
      const home = new URL(packages.includes(id) ? `${id}/playbooks/${id}/` : 'sdlc/', directory);
      const source = readFileSync(new URL(`${id}.md`, home), 'utf8');
      const surfaces = [source];
      const allowed = new Set([id]);
      // DOC is an uncompiled draft. The session Captain selects targets from its enabled catalog.
      if (packages.includes(id)) {
        const bundle = new URL(`${id}.playbook/`, home);
        const gears = readFileSync(new URL(`${id}.gears.md`, bundle), 'utf8');
        for (const call of gears.matchAll(/Captain shall call playbook `([a-z-]+)`/g)) allowed.add(call[1]);
        const { default: registry } = await import(new URL(`${id}.registry.js`, bundle).href);
        const { _internal } = await import(new URL(`${id}.playbook.js`, bundle).href);
        surfaces.push(registry.intent);
        for (const item of parseGearsContract(gears)) {
          if (!item.delegated || !item.player) continue;
          surfaces.push(_internal.composePlayerPrompt({
            sourceItem: item.id, stateId: item.id, role: item.player.toLowerCase(),
            prompt: item.prompt.join('\n'), result: {},
          }, () => 'model'));
        }
      }
      for (const other of ids.filter(name => !allowed.has(name))) {
        const mention = new RegExp('\\b' + other.toUpperCase() + '\\b|`' + other + '`');
        for (const surface of surfaces) expect(surface, `${id} refers to ${other}`).not.toMatch(mention);
      }
    }
  });

  it('preserves instruction fragments, literal relayed quotes, and verbatim fields', () => {
    expect(checkSourceGearsContract(SOURCE, GEARS)).toEqual([]);
    expect([...verbatimFieldsFromGears(GEARS)]).toEqual(['coderOutput']);
    expect(checkLinkedVerbatimContract(GEARS, ['coderOutput'])).toEqual([]);
    expect(sourcePromptFragments(SOURCE).map((fragment) => fragment.kind)).toEqual([
      'instruction',
      'instruction',
      'relay',
    ]);
  });

  it('derives each delegated player from its GEARS acting sentence', () => {
    expect(parseGearsContract(GEARS).map(({ player }) => player)).toEqual([
      'Coder',
      'Reviewer',
    ]);

    const changed = GEARS.replace(
      'Captain shall prompt Reviewer:',
      'Captain shall prompt Coder:',
    );
    expect(parseGearsContract(changed).map(({ player }) => player)).toEqual([
      'Coder',
      'Coder',
    ]);
  });

  it('fails when an authored instruction line is dropped', () => {
    const changed = GEARS.replace('> Do not change files.\n', '');
    expect(checkSourceGearsContract(SOURCE, changed)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^source instruction fragment .* was dropped or changed$/),
      ]),
    );
  });

  it('preserves a reused labeled relay inside a later complete instruction', () => {
    const source = [
      'Captain shall relay the request in quotes (`>`):',
      '',
      '> Original request: <caller-input>',
      '',
      'Captain shall later give Coder this instruction:',
      '',
      '```markdown',
      'Implement the request below.',
      '> Original request: <caller-input>',
      '```',
    ].join('\n');
    const gears = `### FLOW-1

When work starts, Captain shall prompt Coder:

> > Original request: <caller-input>

### FLOW-2

After planning, Captain shall prompt Coder:

> Implement the request below.
> > Original request: <caller-input>
`;
    expect(checkSourceGearsContract(source, gears)).toEqual([]);
  });

  it('fails when Source order is lost', () => {
    const reordered = GEARS.replace(
      '> Review the result.\n> Do not change files.\n>\n> > Coder output: <coder-output>',
      '> > Coder output: <coder-output>\n>\n> Review the result.\n> Do not change files.',
    );
    expect(checkSourceGearsContract(SOURCE, reordered)).toContain(
      'FLOW-2: authored prompt fragments are out of Source order',
    );
  });

  it('fails when the literal relay marker is lost', () => {
    const unquoted = GEARS.replace(
      '> > Coder output: <coder-output>',
      '> Coder output: <coder-output>',
    );
    expect(checkSourceGearsContract(SOURCE, unquoted)).toContain(
      'FLOW-2: relayed player field coderOutput lacks a literal quote marker',
    );
  });

  it('keeps a relayed value the Source authored inside a command line in its own form', () => {
    // pr.md relays the pull request in quotes to `code` and then compares it
    // as a single-quoted shell word inside two commands it authors verbatim.
    const source = [
      'When the checks fail, Captain shall call playbook `code` with the pull request in quotes (`>`):',
      '',
      '> Pull request: \\<pull-request-url\\>',
      '',
      '`pr` makes no more than one fix attempt.',
      'Only after `code` succeeds does `pr` publish the fix.',
      'The checkout can change while the nested `code` call suspends.',
      'The command therefore compares the pull request as data.',
      '',
      'When `code` succeeds, Captain shall publish the fix by running exactly the following command:',
      '',
      `> [ "$(gh pr view --json url --jq .url)" = '<pull-request-url>' ] || exit 1`,
      '> git push',
      '',
    ].join('\n');
    const command = [
      `> [ "$(gh pr view --json url --jq .url)" = '<pull-request-url>' ] || exit 1`,
      '> git push',
    ].join('\n');
    const results = [
      'Results:',
      '- `published`: The command exited with status zero.',
      '- `notPublished`: The command exited with a nonzero status.',
    ].join('\n');
    const gears = (acting: string, lines: string) =>
      `### PR-3\n\nWhen the checks fail, Captain shall call playbook \`code\`:\n\n> > Pull request: <pull-request-url>\n\n### PR-4\n\n${acting}\n\n${lines}\n\n${results}\n`;

    // The item carries the Source's line, so it owes no quote marker.
    expect(
      checkSourceGearsContract(
        source,
        gears(
          'When `code` succeeds, Captain shall publish the fix by running exactly the following command:',
          command,
        ),
      ),
    ).toEqual([]);

    // A line the compiler composed still owes the marker.
    expect(
      checkSourceGearsContract(
        source,
        gears(
          'When `code` succeeds, Captain shall prompt Coder:',
          `> Publish the fix to <pull-request-url>.\n${command}`,
        ),
      ),
    ).toEqual([
      'PR-4: prompt line is not an authored fragment: "Publish the fix to <pull-request-url>."',
      'PR-4: relayed player field pullRequestUrl lacks a literal quote marker',
    ]);
  });

  it('fails when link omits a GEARS-derived verbatim field', () => {
    expect(checkLinkedVerbatimContract(GEARS, [])).toEqual([
      'linked runtime omits verbatim field coderOutput',
    ]);
  });

  it('does not mistake a typed extracted placeholder for a full-output relay', () => {
    const source = [
      'When planning starts, Captain shall give Coder this instruction:',
      '',
      '```markdown',
      'Choose the next IR number.',
      '```',
      '',
      'After planning, Captain shall give Coder this instruction:',
      '',
      '```markdown',
      'Implement IR-<#>.',
      '```',
      '',
    ].join('\n');
    const gears = `### FLOW-1

When planning starts, Captain shall prompt Coder:

> Choose the next IR number.

Results:
- \`planned\`: Coder chose the next IR number. Output shall include \`irNumber: <number>\`.

### FLOW-2

After planning, Captain shall prompt Coder:

> Implement IR-<#>.
`;

    expect(checkSourceGearsContract(source, gears)).toEqual([]);
  });

  it('allows an exact quoted structured field to remain judge-authored', () => {
    const source = [
      'When planning starts, Captain shall give Coder this instruction:',
      '',
      '```markdown',
      'Choose the next IR task.',
      '```',
      '',
      'Captain shall relay the exact task in quotes (`>`):',
      '',
      '> IR task: \\<ir-task\\>',
      '',
    ].join('\n');
    const gears = `### FLOW-1

When planning starts, Captain shall prompt Coder:

> Choose the next IR task.

Results:
- \`planned\`: Coder chose the next task. Output shall include \`irTask: <complete task>\`.

### FLOW-2

After planning, Captain shall prompt Coder:

> > IR task: <ir-task>
`;

    expect(checkSourceGearsContract(source, gears)).toEqual([]);
    expect([...verbatimFieldsFromGears(gears)]).toEqual([]);
  });
});
