// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// compiler-results-30, compiler-results-31: a Source declares its own
// delivery milestones, its package carries them in one fixed form, and the
// machine written as slc/gears2fsm.md states it has the real runtime
// establish them.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { assign, createMachine } from 'xstate';

import {
  checkMachineMilestones,
  checkSourceGearsContract,
  gearsMilestones,
  unjudgedMilestones,
} from '../scripts/check-slc-source-gears.mjs';
import type { PlaybookChildDelivery } from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

const source = `# Release

Roles:

- Builder

When Boss names a version, Captain prompts Builder, relaying the version in quotes (\`>\`):

> <version>

\`\`\`markdown
Write the release notes for this version and keep them on a draft page.
Report the address of the page.
\`\`\`

- When the draft page exists, the notes are drafted (\`partial milestone: notes\`): "Release notes drafted", identified by <page-url>.
- When Builder cannot write them, the workflow fails.

Captain then publishes the release with this command (\`$\`):

> version='<version>'
> test "$version" != 0.0.0

- When it succeeds, the release is published (\`complete milestone: release\`): "Release published", identified by <version>.
- When it fails, the workflow fails.

Captain then calls \`announce\`, whose milestones are this workflow's own (\`relay milestones\`):

> Announce <page-url>.

When \`announce\` returns the address of an announcement, the release is announced (\`partial milestone: announcement\`): "Release announced", identified by <announcement-url>.
`;

const gears = `# release: Release

## Intent

The workflow publishes one version and announces it.

Roles:

- Builder

## External Behavior

### release-4

When [[release-1](#release-1)] ends with \`drafted\`, \`release\` shall establish the partial delivery milestone \`notes\`, "Release notes drafted", identified by \`pageUrl\`.

### release-5

When [[release-2](#release-2)] ends with \`published\`, \`release\` shall establish the complete delivery milestone \`release\`, "Release published", identified by \`version\`.

### release-6

When [[release-3](#release-3)] ends with the address of an announcement, \`release\` shall establish the partial delivery milestone \`announcement\`, "Release announced", identified by \`announcementUrl\`.

### release-7

\`release\` shall relay the delivery milestones of [[release-3](#release-3)].

## Internal Behavior

### release-1

When Boss names a version, Captain shall prompt Builder:

> > <version>
>
> Write the release notes for this version and keep them on a draft page.
> Report the address of the page.

Results:
- \`drafted\`: The draft page exists. Output shall include \`pageUrl: <page address>\`.
- \`undrafted\`: Builder could not write the notes.

### release-2

When Builder drafts the notes [[release-1](#release-1)], Captain shall run:

> version='<version>'
> test "$version" != 0.0.0

Results:
- \`published\`: The command exited with status zero.
- \`unpublished\`: The command exited with a nonzero status.

### release-3

When the release is published [[release-2](#release-2)], Captain shall call playbook \`announce\`:

> Announce <page-url>.

## Verification

### release-8

When Boss names a version, the run shall show each milestone [[release-4](#release-4)] [[release-5](#release-5)] [[release-6](#release-6)] [[release-7](#release-7)] as its step [[release-1](#release-1)] [[release-2](#release-2)] [[release-3](#release-3)] ends.
`;

const edit = (text: string, from: string, to: string) => {
  expect(text.split(from)).toHaveLength(2);
  return text.replace(from, () => to);
};

/** The same release, identified by what its publishing command prints. */
const PRINT = 'printf %s "https://example.com/releases/$version"';
const KEPT = ' Output shall include `releaseUrl: <standard output>`.';
const printing = () => ({
  source: edit(edit(edit(source, 'test "$version" != 0.0.0', PRINT),
    'with this command (`$`):', 'with this command (`$`) and keeps the address it prints as <release-url>:'),
  '"Release published", identified by <version>', '"Release published", identified by <release-url>'),
  gears: edit(edit(edit(gears, 'test "$version" != 0.0.0', PRINT),
    '- `published`: The command exited with status zero.', `- \`published\`: The command exited with status zero.${KEPT}`),
  '"Release published", identified by `version`', '"Release published", identified by `releaseUrl`'),
});

const accepted = (outcome: string, target: string) => ({
  type: 'playbook.acceptedOutcome',
  params: { source: 'draftNotes', target, acceptedOutcome: outcome },
});
const meta = (stateId: string, extra: object = {}) => ({
  playbook: { stateId, description: stateId, ...extra },
});
const outputOf = (event: unknown) => (event as { output: Record<string, unknown> }).output;
const failed = { target: 'failed' };

/**
 * What gears2fsm compiles the package above to, without its Boss-question
 * arms; with `printed`, the package whose publishing command keeps its output.
 */
const releaseMachine = ({ printed = false } = {}) => createMachine({
  id: 'release',
  initial: 'ready',
  context: {} as { version?: string; pageUrl?: string; releaseUrl?: string },
  states: {
    ready: {
      meta: meta('ready'), tags: ['playbook.parked'],
      on: { BOSS_TASK: {
        target: 'draftNotes',
        actions: assign({ version: ({ event }) => (event as unknown as { version: string }).version }),
      } },
    },
    draftNotes: {
      meta: meta('draftNotes', { role: 'builder' }), tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'draftNotes', sourceItem: 'release-1', role: 'builder',
          prompt: '> <version>\n\nWrite the release notes for this version and keep them on a draft page.\nReport the address of the page.',
          version: context.version,
          result: {
            drafted: 'The draft page exists. Output shall include `pageUrl: <page address>`.',
            undrafted: 'Builder could not write the notes.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) => outputOf(event).guard === 'drafted' && typeof outputOf(event).pageUrl === 'string',
            target: 'publish',
            actions: [
              accepted('drafted', 'publish'),
              assign({ pageUrl: ({ event }) => outputOf(event).pageUrl as string }),
              { type: 'playbook.deliveryMilestone', params: {
                key: 'notes', meaning: 'Release notes drafted', complete: false,
                identifiers: [{ name: 'pageUrl', from: 'result', path: ['pageUrl'] }],
              } },
            ],
          },
          { guard: ({ event }) => outputOf(event).guard === 'undrafted', target: 'failed', actions: accepted('undrafted', 'failed') },
          failed,
        ],
        onError: failed,
      },
    },
    publish: {
      meta: meta('publish'), tags: ['playbook.busy'],
      invoke: {
        src: 'script',
        input: ({ context }) => ({
          stateId: 'publish', sourceItem: 'release-2',
          command: `version='<version>'\n${printed ? PRINT : 'test "$version" != 0.0.0'}`,
          values: { version: context.version },
          ...(printed ? { keepStdout: true } : {}),
          result: {
            published: `The command exited with status zero.${printed ? KEPT : ''}`,
            unpublished: 'The command exited with a nonzero status.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) => outputOf(event).guard === 'published' && outputOf(event).exitStatus === 0 &&
              (!printed || typeof outputOf(event).stdout === 'string'),
            target: 'announce',
            actions: [
              ...(printed ? [assign({ releaseUrl: ({ event }) => outputOf(event).stdout as string })] : []),
              { type: 'playbook.deliveryMilestone', params: {
                key: 'release', meaning: 'Release published', complete: true, scriptExit: 0,
                identifiers: [printed
                  ? { name: 'releaseUrl', from: 'context', path: ['releaseUrl'] }
                  : { name: 'version', from: 'context', path: ['version'] }],
              } },
            ],
          },
          failed,
        ],
        onError: failed,
      },
    },
    announce: {
      meta: meta('announce', { delivery: { relay: true } }), tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'announce', sourceItem: 'release-3', playbookId: 'announce', text: `Announce ${context.pageUrl}.`,
        }),
        onDone: [
          {
            guard: ({ event }) => typeof outputOf(event)?.announcementUrl === 'string',
            target: 'done',
            actions: { type: 'playbook.deliveryMilestone', params: {
              key: 'announcement', meaning: 'Release announced', complete: false,
              identifiers: [{ name: 'announcementUrl', from: 'result', path: ['announcementUrl'] }],
            } },
          },
          failed,
        ],
        onError: failed,
      },
    },
    failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
  },
}, { actions: { 'playbook.acceptedOutcome': () => {}, 'playbook.deliveryMilestone': () => {} } });

const page = 'https://example.com/notes';
const announcement = 'https://example.com/news/7';
const milestone = (key: string, meaning: string, complete: boolean, identifiers: Record<string, string>) => ({
  key, meaning, complete, identifiers: Object.entries(identifiers).map(([name, value]) => ({ name, value })),
});

async function run(version: string, { printed = false, outcome = 'drafted', announced = { announcementUrl: announcement } as object } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'compiler-milestones-'));
  onTestFinished(() => rm(cwd, { recursive: true, force: true }));
  const runtime = createXStatePlaybookRuntime(releaseMachine({ printed }), {
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'BOSS_TASK', textField: 'version' },
    roleStates: { draftNotes: { role: 'builder', label: 'draftNotes' } },
    outcomeAuthority: { governedPlayerStates: { draftNotes: {
      drafted: { fields: { pageUrl: 'semantic' } },
      undrafted: { fields: {} },
    } } },
  })({});
  const unexpected = async (): Promise<never> => { throw new Error('unexpected host call'); };
  const sessionId = randomUUID();
  let child: PlaybookChildDelivery | undefined;
  await runtime.init({
    playbookId: 'release', sessionId, rootSessionId: sessionId, depth: 0, cwd,
    roleBindings: { builder: { playerId: 'release.builder', promptIdentity: 'Builder' } },
    ports: {
      callCaptain: unexpected,
      callPlayer: async () => ({ status: 'ok', finalText: `The notes are at ${page}.` }),
      callJudge: async () => JSON.stringify({ guard: outcome, ...(outcome === 'drafted' ? { pageUrl: page } : {}) }),
      // The shell hands over the called playbook's own proof before its result.
      callPlaybook: async ({ callId, playbookId, text }) => {
        expect(text).toBe(`Announce ${page}.`);
        const childSessionId = randomUUID();
        child = { callId, playbookId, childSessionId, delivery: {
          scopeId: randomUUID(),
          milestones: [milestone('announce/mail', 'Mail sent', false, { list: 'users' })],
        } };
        runtime.acceptChildDelivery!(child);
        return { state: 'settled', result: { status: 'ok', playbookId, childSessionId, output: announced as never } };
      },
      readChildDelivery: (callId) => (child?.callId === callId ? child : undefined),
      emitStatus: async () => {}, emitTelemetry: async () => {},
    },
  });
  try {
    const result = await runtime.handleBossInput({ text: version, signal: new AbortController().signal });
    return { state: result.state.stateId, milestones: runtime.describeDelivery!().record.milestones };
  } finally {
    await runtime.dispose();
  }
}

describe('delivery milestones a Source declares (compiler-results-31)', () => {
  it('are carried by the package and annotated on the machine', () => {
    expect(checkSourceGearsContract(source, gears)).toEqual([]);
    expect(checkMachineMilestones(gears, releaseMachine())).toEqual([]);
  });

  it('are established by the outcomes the run accepts, the called playbook\'s own among them', async () => {
    expect(await run('1.2.0')).toEqual({ state: 'done', milestones: [
      milestone('release/notes', 'Release notes drafted', false, { pageUrl: page }),
      milestone('release/release', 'Release published', true, { version: '1.2.0' }),
      milestone('announce/mail', 'Mail sent', false, { list: 'users' }),
      milestone('release/announcement', 'Release announced', false, { announcementUrl: announcement }),
    ] });
  });

  it('may be identified by what the same command prints', async () => {
    const { source: from, gears: to } = printing();
    expect(checkSourceGearsContract(from, to)).toEqual([]);
    expect(checkMachineMilestones(to, releaseMachine({ printed: true }))).toEqual([]);
    const { state, milestones } = await run('1.2.0', { printed: true });
    expect(state).toBe('done');
    expect(milestones).toContainEqual(
      milestone('release/release', 'Release published', true, { releaseUrl: 'https://example.com/releases/1.2.0' }));
  });

  it('are not established by an outcome the Source does not name', async () => {
    expect(await run('1.2.0', { outcome: 'undrafted' })).toEqual({ state: 'failed', milestones: [] });
    // A nonzero exit.
    expect(await run('0.0.0')).toEqual({ state: 'failed', milestones: [
      milestone('release/notes', 'Release notes drafted', false, { pageUrl: page }),
    ] });
    // A result without the address the Source requires.
    const unannounced = await run('1.2.0', { announced: {} });
    expect(unannounced.state).toBe('failed');
    expect(unannounced.milestones.map(({ key }) => key)).toEqual(['release/notes', 'release/release', 'announce/mail']);
  });
});

describe('the Source-to-GEARS check of milestones (compiler-results-30)', () => {
  const finds = (from: string, to: string) => checkSourceGearsContract(from, to);

  it('reads the marker, the meaning and the values in any Source language', () => {
    const chinese = edit(source,
      '- When it succeeds, the release is published (`complete milestone: release`): "Release published", identified by <version>.',
      '- 命令成功即已发布（`complete milestone: release`）：「Release published」，由 <version> 标识。');
    expect(finds(chinese, gears)).toEqual([]);
  });

  it.each([
    ['“Release "1" published”', 'straight ones inside others', false],
    ['「Release "1" published」', 'straight ones inside corner ones', false],
    ['“Release 「1」 published”', 'corner ones inside curly ones', true],
    ['「Release “1” published」', 'curly ones inside corner ones', true],
    ['"Release “1” published"', 'curly ones inside straight ones', true],
  ])('runs the meaning %s to the closing mark of its own quotes: %s', (quoted, _name, accepted) => {
    const from = edit(source, '"Release published", identified by <version>', `${quoted}, identified by <version>`);
    const to = edit(gears, '"Release published", identified by `version`', `"${quoted.slice(1, -1)}", identified by \`version\``);
    if (accepted) expect(finds(from, to)).toEqual([]);
    else {
      expect(finds(from, to)).toContain(
        'source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered');
    }
  });

  // A called playbook's outcome is a condition in words on both sides of each
  // comparison, so the checker says that it leaves it to a reader and a run.
  it('says which outcomes it leaves to a reader and which to a run', async () => {
    const wrong = edit(gears, 'ends with the address of an announcement', 'ends with no address of an announcement');
    expect(finds(source, wrong)).toEqual([]);
    expect(checkMachineMilestones(wrong, releaseMachine())).toEqual([]);
    expect(unjudgedMilestones(wrong)).toEqual([
      'release-4: read in Source that milestone notes, "Release notes drafted", belongs where release-1 ends with `drafted`',
      'release-5: read in Source that milestone release, "Release published", belongs where release-2 ends with `published`',
      'release-6: read in Source that milestone announcement, "Release announced", belongs where release-3 ends with no address of an announcement; ' +
        'only runs of release-3 with this and every other ending show that the machine establishes it there alone',
    ]);
    const cwd = await mkdtemp(join(tmpdir(), 'compiler-milestones-'));
    onTestFinished(() => rm(cwd, { recursive: true, force: true }));
    const [from, to] = [join(cwd, 'release.md'), join(cwd, 'release.gears.md')];
    const check = async (text: string) => {
      await writeFile(from, source);
      await writeFile(to, text);
      const { status, stdout, stderr } = spawnSync(process.execPath,
        [fileURLToPath(new URL('../scripts/check-slc-source-gears.mjs', import.meta.url)), from, to], { encoding: 'utf8' });
      return { status, stdout, stderr };
    };
    const told = unjudgedMilestones(gears).map((line) => `not judged: ${line}\n`).join('');
    expect(await check(gears)).toEqual({ status: 0, stdout: told, stderr: '' });
    expect(await check(edit(gears, '`notes`', '`draft`'))).toMatchObject({ status: 1, stdout: '' });
  });

  it('counts equal declarations, and lets one passage cover several calls', () => {
    const again = '\nWhen `announce` is called again and returns the address of an announcement, the release is announced (`partial milestone: announcement`): "Release announced", identified by <announcement-url>.\n';
    expect(finds(source + again, gears)).toEqual([
      'source partial milestone announcement, "Release announced", identified by announcementUrl was dropped or changed',
    ]);
    const item = (id: number) => gears.split(`### release-${id}\n`)[1]!.split('\n###')[0]!.split('\n## ')[0]!;
    const twice = edit(gears, '## Internal Behavior', `### release-9\n${item(6)}\n### release-10\n${item(7)}\n## Internal Behavior`);
    expect(finds(source + again, twice)).toEqual([]);
    expect(finds(source, twice)).toEqual([]);
  });

  it('takes code that only mentions a milestone for no marker', () => {
    expect(finds(`${source}\nCaptain then tags the tree (\`git tag milestone-1\`).\n`, gears)).toEqual([]);
  });

  it.each([
    ['tildes', '~~~markdown', '~~~'],
    ['tildes that hold backticks', '~~~', '~~~~', '```'],
    ['four backticks that hold three', '````', '````', '```'],
  ])('takes a marker inside a fence of %s for none, and reads on after it', (_name, open, close, inside = '') => {
    const example = 'It ends (`complete milestone: example`): "Example", identified by <version>.';
    expect(finds(`${source}\n${open}\n${inside}\n${example}\n${close}\n`, gears)).toEqual([]);
    expect(finds(`${source}\n${open}\n${inside}\n${close}\n\n${example}\n`, gears)).toEqual([
      'source complete milestone example, "Example", identified by version was dropped or changed',
    ]);
  });

  it.each([
    ['a lost milestone', '- When it succeeds, the release is published (`complete milestone: release`): "Release published", identified by <version>.',
      '- When it succeeds, the release is out (`complete milestone: shipped`): "Release published", identified by <version>.',
      ['source complete milestone shipped, "Release published", identified by version was dropped or changed',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s']],
    ['a missing meaning', ': "Release published", identified by <version>', ', identified by <version>',
      ['source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s']],
    ['a missing value', '"Release published", identified by <version>', '"Release published"',
      ['source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s']],
    ['a value named twice', 'identified by <version>.', 'identified by <version>. It carries <version>.',
      ['source milestone marker `complete milestone: release` at line 24 names version more than once before its paragraph ends',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s']],
    ['a misspelled marker', '`relay milestones`', '`relay milestone`',
      ['source milestone marker `relay milestone` at line 27 is not `complete milestone: <key>`, `partial milestone: <key>` or `relay milestones`',
        'source relays the milestones of 0 call(s), the package of 1']],
    ['a paragraph shared with a command', "Captain then publishes the release with this command (`$`):",
      "Captain then calls it out (`relay milestones`) with this command (`$`):",
      ['source milestone marker `relay milestones` at line 19 shares a paragraph with a command marker',
        'source relays the milestones of 2 call(s), the package of 1']],
  ] as const)('refuses %s in the Source', (_name, from, to, findings) => {
    expect(finds(edit(source, from, to), gears)).toEqual(findings);
  });

  it('refuses a kept output that the zero exit does not supply', () => {
    // Only an earlier failed attempt could have left a value there.
    const { source: from, gears: to } = printing();
    const nonzero = '- `unpublished`: The command exited with a nonzero status.';
    expect(finds(from, edit(edit(to, KEPT, ''), nonzero, `${nonzero}${KEPT}`))).toEqual([
      'release-5: milestone release is identified by releaseUrl, which `published` does not return',
    ]);
  });

  it.each([
    ['a lost relay', '`release` shall relay the delivery milestones of [[release-3](#release-3)].', 'The run ends.',
      ['source relays the milestones of 1 call(s), the package of 0']],
    ['a relay of another item', 'milestones of [[release-3](#release-3)]', 'milestones of [[release-2](#release-2)]',
      ['release-7: relays the milestones of release-2, which is no nested-call item']],
    ['an undeclared outcome', 'ends with `drafted`', 'ends with `written`',
      ['release-4: milestone notes names no declared outcome of release-1']],
    ['a nonzero exit', 'ends with `published`', 'ends with `unpublished`',
      ['release-5: milestone release names no zero-exit outcome of release-2']],
    ['an item that acts on nothing', 'When [[release-1](#release-1)] ends', 'When [[release-7](#release-7)] ends',
      ['release-4: milestone notes cites release-7, which is no delegated, script or nested-call item']],
    ['a verbatim final text as a value', '`pageUrl: <page address>`', '`pageUrl: <verbatim final text>`',
      ['release-4: milestone notes is identified by pageUrl, which is a whole final text']],
    ['a value the outcome does not return', 'milestone `notes`, "Release notes drafted", identified by `pageUrl`',
      'milestone `notes`, "Release notes drafted", identified by `version`',
      ['source partial milestone notes, "Release notes drafted", identified by pageUrl was dropped or changed',
        'release-4: partial milestone notes, "Release notes drafted", identified by version is not the source\'s',
        'release-4: milestone notes is identified by version, which `drafted` does not return']],
    ['a loose form', 'shall establish the partial delivery milestone `notes`', 'shall record the partial delivery milestone `notes`',
      ['source partial milestone notes, "Release notes drafted", identified by pageUrl was dropped or changed']],
  ] as const)('refuses %s in the package', (_name, from, to, findings) => {
    expect(finds(source, edit(gears, from, to))).toEqual(findings);
  });
});

describe('the GEARS-to-machine check of milestones (compiler-results-31)', () => {
  const mutated = (change: (states: any) => void) => {
    const machine = releaseMachine();
    change(machine.config.states);
    return checkMachineMilestones(gears, machine);
  };
  it('reports what a machine omits or invents', () => {
    expect(mutated(({ publish }) => { publish.invoke.onDone[0].actions = []; })).toEqual([
      'machine omits release-2 published: complete milestone release, "Release published", identified by version',
    ]);
    expect(mutated(({ announce }) => { delete announce.meta.playbook.delivery; })).toEqual(['machine omits release-3: relay']);
    expect(mutated(({ draftNotes }) => { draftNotes.invoke.onDone[1].actions = [
      draftNotes.invoke.onDone[1].actions, draftNotes.invoke.onDone[0].actions[2],
    ]; })).toEqual([
      'machine invents release-1 undrafted: partial milestone notes, "Release notes drafted", identified by pageUrl',
    ]);
  });
});

describe('the published definitions', () => {
  const read = (file: string) => readFileSync(new URL(`../slc/${file}`, import.meta.url), 'utf8');
  const section = (file: string) => read(file).split('### Delivery milestones\n')[1]!.split('\n### ')[0]!;

  it('show one milestone in the same words at each stage', () => {
    const [example, forms] = [...section('text2gears.md').matchAll(/```markdown\n([\s\S]*?)```/g)].map((match) => match[1]!);
    expect(example).toContain('(`complete milestone: release`): "Release published", identified by <version> and <page-url>.');
    const { milestones, relays } = gearsMilestones(forms!.trim().split('\n\n')
      .map((line, index) => `### release-${index + 1}\n\n${line}\n`).join('\n'));
    expect(milestones).toEqual([{
      id: 'release-1', source: 'release-4', ending: '`published`', outcome: 'published', key: 'release', complete: true,
      meaning: 'Release published', identifiers: ['version', 'pageUrl'],
    }]);
    expect(relays).toEqual([{ id: 'release-2', source: 'release-5' }]);
    const action = /```ts\n([\s\S]*?)```/.exec(section('gears2fsm.md'))![1]!;
    expect(action).toContain("key: 'release',\n    meaning: 'Release published',\n    complete: true,");
    expect([...action.matchAll(/name: '(\w+)'/g)].map((match) => match[1])).toEqual(['version', 'pageUrl']);
  });

  // DR-128: a playbook that needs Git does its Git work in its own steps.
  it('carry no declaration for PR or DEV and give an artifact no repository outcome', () => {
    for (const file of ['text2gears.md', 'gears2fsm.md']) {
      const text = read(file);
      for (const word of ['repositoryDisposition', 'latestCommit', 'effect-owned', 'receipt-owned',
        'maintained PR', 'prDelivery', 'devDelivery']) {
        expect(text, file).not.toContain(word);
      }
    }
    const link = read('link.md');
    expect(link).not.toContain('repositoryDisposition');
    expect(link).not.toContain('latestCommit');
    expect(link).toContain('`{ artifactSchema: 4, runtimeAbi }`');
    expect(link).not.toMatch(/repository|worktree|receipt-owned|ledger/iu);
  });
});
