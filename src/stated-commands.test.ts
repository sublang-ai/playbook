// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Commands a Source states with the (`$`) marker and the output a command
// keeps, held to slc/text2gears.md by the supplied Source-to-GEARS checker:
// compiler-results-25 and compiler-results-27.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  checkSourceGearsContract,
  sourcePromptFragments,
} from '../scripts/check-slc-source-gears.mjs';
import { prefixPrompts } from '../slc/prefix-prompts.mjs';

const definition = (name: string): string =>
  readFileSync(new URL(`../slc/${name}.md`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

const SOURCE = `# Observe

When work starts, Captain runs (\`$\`) and keeps what the command prints as \\<observation\\>:

> git status --porcelain=v2 --branch

Captain then refreshes the remote:

> git fetch --quiet

After that, Captain gives Coder the following instruction and relays the observation in quotes (\`>\`):

> Observation: \\<observation\\>

\`\`\`markdown
Explain the working tree.
\`\`\`

At last, Captain records it （\`$\`）：

> seen='\\<observation\\>'
> mkdir -p notes
> printf %s "$seen" > notes/seen
`;

const OBSERVE = `### observe-1

When work starts, Captain shall run:

> git status --porcelain=v2 --branch

Results:
- \`observed\`: The command exited with status zero. Output shall include \`observation: <standard output>\`.
- \`failed\`: The command exited with a nonzero status.
`;
const REFRESH = `### observe-2

After the observation, Captain shall refresh the remote:

> git fetch --quiet

Results:
- \`refreshed\`: The remote was fetched.
- \`failed\`: The fetch failed.
`;
const EXPLAIN = `### observe-3

After the refresh, Captain shall prompt Coder:

> > Observation: <observation>
>
> Explain the working tree.
`;
const RECORD = `### observe-4

After Coder finishes, Captain shall run:

> seen='<observation>'
> mkdir -p notes
> printf %s "$seen" > notes/seen

Results:
- \`ok\`: The command exited with status zero.
- \`failed\`: The command exited with a nonzero status.
`;
const gears = (...items: string[]): string =>
  `# observe: Observe\n\n## External Behavior\n\n${items.join('\n')}`;
const PLAIN = gears(OBSERVE, REFRESH, EXPLAIN, RECORD);

describe('a command Source states', () => {
  it('is read from either marker form, and an unmarked blockquote is not one', () => {
    expect(
      sourcePromptFragments(SOURCE).map(({ kind, lines }) => [kind, lines]),
    ).toEqual([
      ['command', ['git status --porcelain=v2 --branch']],
      ['prompt', ['git fetch --quiet']],
      ['relay', ['> Observation: <observation>']],
      ['instruction', ['Explain the working tree.']],
      ['command', ["seen='<observation>'", 'mkdir -p notes', 'printf %s "$seen" > notes/seen']],
    ]);
  });

  it('is accepted as a verbatim script item', () => {
    expect(checkSourceGearsContract(SOURCE, PLAIN)).toEqual([]);
  });

  const notWhole = (line: number): string =>
    `source command at line ${line} is not the whole blockquote of a \`Captain shall run:\` item`;
  it.each([
    [
      'given to an agent',
      gears(
        OBSERVE.replace('Captain shall run:', 'Captain shall prompt Coder:'),
        REFRESH, EXPLAIN, RECORD,
      ),
      notWhole(5),
    ],
    [
      'altered',
      gears(OBSERVE.replace('=v2', '=v1'), REFRESH, EXPLAIN, RECORD),
      notWhole(5),
    ],
    ['omitted', gears(REFRESH, EXPLAIN, RECORD), notWhole(5)],
    [
      'split',
      gears(
        OBSERVE, REFRESH, EXPLAIN,
        RECORD.replace('> printf %s "$seen" > notes/seen\n', ''),
        RECORD.replace('observe-4', 'observe-5').replace("> seen='<observation>'\n> mkdir -p notes\n", ''),
      ),
      notWhole(21),
    ],
    [
      'added to',
      gears(OBSERVE.replace('> git status', '> set -e\n> git status'), REFRESH, EXPLAIN, RECORD),
      notWhole(5),
    ],
  ])('is refused where it is %s', (_how, text, finding) => {
    expect(checkSourceGearsContract(SOURCE, text)).toContain(finding);
  });

  it.each([
    [
      'no blockquote',
      'Captain runs (`$`):\n\n```sh\nmake\n```\n',
      'source command marked at line 1 has no blockquote stating the command',
    ],
    ['an empty command', 'Captain runs (`$`):\n\n>\n', 'source command at line 3 is empty'],
    [
      'a second blockquote',
      'Captain runs (`$`):\n\n> make\n\n> make install\n',
      'source command marked at line 1 is followed by a second blockquote at line 5',
    ],
    [
      'a command line that lacks its `>`',
      'Captain runs (`$`):\n\n> make\nmake install\n',
      'source command marked at line 1 has line 4 directly after its blockquote, without `>` or a blank line between',
    ],
    [
      'the quoted-relay marker as well',
      'Captain runs (`$`) and relays (`>`):\n\n> make\n',
      'source command marked at line 1 also carries the quoted-relay marker',
    ],
    [
      'two placeholders beside the marker',
      'Captain runs (`$`) for `<branch>` and keeps `<head>`:\n\n> make\n',
      'source command marked at line 1 names more than one placeholder for what it prints',
    ],
  ])('is refused with %s, naming the step and the rule', (_what, source, finding) => {
    const item = `### x-1\n\nWhen work starts, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`;
    expect(checkSourceGearsContract(source, item)).toContain(finding);
  });

  /** The findings of one stated command, compiled verbatim. */
  const placement = (command: string[]): string[] => {
    const quote = (escape: boolean) => command
      .map((line) => `> ${escape ? line.replaceAll('<b>', '\\<b\\>') : line}`)
      .join('\n');
    return checkSourceGearsContract(
      `Captain runs (\`$\`):\n\n${quote(true)}\n`,
      `### x-1\n\nWhen work starts, Captain shall run:\n\n${quote(false)}\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`,
    );
  };

  it.each([
    ['one assignment', ["b='<b>'", 'git switch "$b"']],
    ['several', ["b='<b>'", "_B2='<b>'", '', 'echo "$b$_B2" # b']],
    ['an assignment alone', ["b='<b>'"]],
    ['no placeholder', ["cat <<'EOF' > \"a'b\"", "it's", 'EOF']],
  ])('is accepted with %s', (_what, command) => {
    expect(placement(command)).toEqual([]);
  });

  it.each([
    ['as a quoted word', ["git switch '<b>'"]],
    ['unquoted', ['git switch <b>']],
    ['inside a longer word', ["printf %s prefix'<b>'suffix"]],
    ['in a here-document that a number ends', ['cat <<1', "'<b>'", '1']],
    ['in a second here-document', ['cat <<FIRST <<SECOND', 'x', 'FIRST', "'<b>'", 'SECOND']],
    ['after a here-document', ['cat <<END-IT', 'x', 'END-IT', "echo '<b>'"]],
    ['in an assignment after another line', ['set -e', "b='<b>'"]],
    ['in an assignment after a blank line', ['', "b='<b>'"]],
    ['in an assignment inside a quotation', ["sh -c '", "b='<b>'", "'"]],
    ['in an assignment inside a here-document', ['cat <<EOF', "b='<b>'", 'EOF']],
    ['in part of the value', ["b='x<b>'"]],
    ['in a value that goes on', ["b='<b>'x"]],
    ['unquoted in an assignment', ['b=<b>']],
    ['in double quotes in an assignment', ['b="<b>"']],
    ['in an exported assignment', ["export b='<b>'"]],
    ['in an assignment before a command', ["b='<b>' git status"]],
    ['in an indented assignment', ["  b='<b>'"]],
    ['in a comment', ["# '<b>'"]],
  ])('is refused with a placeholder %s', (_where, command) => {
    expect(placement(command)).toEqual([
      "source command at line 3: placeholder <b> is not on an opening line `name='<b>'`",
    ]);
  });

  it.each([
    ['a comparison', '[ "$a" \\> "$b" ]', '[ "$a" > "$b" ]'],
    ['a word boundary', "grep '\\<b' f", "grep '<b' f"],
  ])('is read with every backslash the shell sees, as in %s', (_what, command, unescaped) => {
    expect(sourcePromptFragments(`Captain runs (\`$\`):\n\n> ${command}\n`)[0]!.lines).toEqual([command]);
    expect(placement([command])).toEqual([]);
    expect(
      checkSourceGearsContract(
        `Captain runs (\`$\`):\n\n> ${command}\n`,
        `### x-1\n\nWhen work starts, Captain shall run:\n\n> ${unescaped}\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`,
      ),
    ).toContain('source command at line 3 is not the whole blockquote of a `Captain shall run:` item');
  });

  it('is the only thing a script item may come from', () => {
    const script = REFRESH.replace('Captain shall refresh the remote:', 'Captain shall run:');
    expect(checkSourceGearsContract(SOURCE, gears(OBSERVE, script, EXPLAIN, RECORD))).toContain(
      'observe-2: is a script item, but the source marks no such command',
    );
  });

  const item = (body: string, kept = '') =>
    `### x-1\n\n${body}\n\nResults:\n- \`ok\`: Zero.${kept}\n- \`failed\`: Nonzero.\n`;
  const RUN = 'When due, Captain shall run:\n\n> make';

  it.each([
    ['a second blockquote', `${RUN}\n\n> rm -rf build`],
    ['a blockquote ahead of its clause', `> rm -rf build\n\n${RUN}`],
    ['a space before the colon of its clause', RUN.replace('run:', 'run :')],
  ])('is not carried by an item with %s', (_what, body) => {
    expect(checkSourceGearsContract('Captain runs (`$`):\n\n> make\n', item(body))).toContain(notWhole(3));
  });

  it('is needed by a script item whose clause follows another blockquote', () => {
    const source = 'Captain gives Coder this:\n\n> Work.\n';
    expect(checkSourceGearsContract(source, item(`> Work.\n\n${RUN}`))).toContain(
      'x-1: is a script item, but the source marks no such command',
    );
  });

  it('is marked in its own list item, whatever the items beside it name', () => {
    const list = (...items: string[]) => `${items.join('\n')}\n\n> make\n`;
    const relay = '1. Captain prompts Coder with <task>.';
    expect(checkSourceGearsContract(list(relay, '2. Captain runs the tests (`$`):'), item(RUN))).toEqual([]);
    expect(
      checkSourceGearsContract(
        list(relay, '2. Captain runs the tests (`$`)', '   and keeps <log>:'),
        item(RUN, ' Output shall include `log: <standard output>`.'),
      ),
    ).toEqual([]);
    expect(
      checkSourceGearsContract(list('- Captain runs the tests (`$`):', '- Captain waits:'), item(RUN)),
    ).toContain('source command marked at line 1 has no blockquote stating the command');
  });

  it('takes one script item for each statement of the same command', () => {
    const twice = 'First (`$`):\n\n> make\n\nThen again (`$`):\n\n> make\n';
    const item = (id: string) =>
      `### ${id}\n\nWhen due, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`;
    expect(checkSourceGearsContract(twice, item('x-1') + item('x-2'))).toEqual([]);
    expect(checkSourceGearsContract(twice, item('x-1'))).toEqual([notWhole(7)]);
  });
});

describe('a script item\'s results', () => {
  const withResults = (...bullets: string[]): string =>
    gears(OBSERVE.replace(/Results:\n[^]*$/, `Results:\n${bullets.join('\n')}\n`), REFRESH, EXPLAIN, RECORD);
  const KEEPS = 'Output shall include `observation: <standard output>`.';

  it('may keep one output on either or both', () => {
    for (const text of [
      withResults(`- \`observed\`: Zero. ${KEEPS}`, `- \`failed\`: Nonzero. ${KEEPS}`),
      withResults('- `observed`: Zero.', `- \`failed\`: Nonzero. ${KEEPS}`),
    ]) {
      expect(checkSourceGearsContract(SOURCE, text)).toEqual([]);
    }
  });

  it('keep what the marked paragraph names, in every later reading of the package', () => {
    const lost = 'observe-1: no result keeps observation: a placeholder beside a command\'s marker names what the command prints';
    // The later items still relay <observation>.
    const silent = gears(OBSERVE.replace(` ${KEEPS}`, ''), REFRESH, EXPLAIN, RECORD);
    expect(checkSourceGearsContract(SOURCE, silent)).toEqual([lost]);
    const unnamed = SOURCE.replace(' and keeps what the command prints as \\<observation\\>', '');
    expect(checkSourceGearsContract(unnamed, PLAIN)).toEqual([
      'observe-1: keeps observation, which the source does not name where it marks the command',
    ]);
    const renamed = gears(OBSERVE.replace('observation:', 'status:'), REFRESH, EXPLAIN, RECORD);
    expect(checkSourceGearsContract(SOURCE, renamed)).toEqual([
      lost,
      'observe-1: keeps status, which the source does not name where it marks the command',
    ]);
  });

  it('keep the same command\'s output under each name Source gives it', () => {
    const twice = '先运行（`$`），把输出记为 `<first-look>`：\n\n> make\n\n再运行（`$`），把输出记为 `<last-look>`：\n\n> make\n';
    const item = (id: string, field: string) =>
      `### ${id}\n\nWhen due, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero. Output shall include \`${field}: <standard output>\`.\n- \`failed\`: Nonzero.\n`;
    for (const [first, last] of [['firstLook', 'lastLook'], ['lastLook', 'firstLook']] as const) {
      expect(checkSourceGearsContract(twice, item('x-1', first) + item('x-2', last))).toEqual([]);
    }
    expect(checkSourceGearsContract(twice, item('x-1', 'firstLook') + item('x-2', 'firstLook'))).toContain(
      'x-2: no result keeps lastLook: a placeholder beside a command\'s marker names what the command prints',
    );
  });

  const TWO = 'observe-1: a script item has exactly two results, zero exit first, and no needsBossReply';
  it.each([
    ['a third result', [`- \`observed\`: Zero. ${KEEPS}`, '- `failed`: One.', '- `broken`: Other.'], TWO],
    ['a Boss question', [`- \`observed\`: Zero. ${KEEPS}`, '- `needsBossReply`: Asks.'], TWO],
    [
      'a second property',
      [`- \`observed\`: Zero. ${KEEPS}`, '- `failed`: Nonzero. Output shall include `reason: <standard output>`.'],
      'observe-1: a script item declares at most one output property',
    ],
    [
      'a final-text annotation',
      ['- `observed`: Zero. Output shall include `observation: <verbatim final text>`.', '- `failed`: Nonzero.'],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
    [
      'another annotation',
      ['- `observed`: Zero. Output shall include `observation: <the branch name>`.', '- `failed`: Nonzero.'],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
    [
      'no annotation',
      ['- `observed`: Zero. Output shall include `observation`.', '- `failed`: Nonzero.'],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
  ])('are refused with %s', (_what, bullets, finding) => {
    expect(checkSourceGearsContract(SOURCE, withResults(...bullets))).toContain(finding);
  });

  it('may not keep an output under a name an agent writes', () => {
    const text = PLAIN.replace(
      '> Explain the working tree.\n',
      '> Explain the working tree.\n\nResults:\n- `explained`: Coder explained. Output shall include `observation: <verbatim final text>`.\n',
    );
    expect(checkSourceGearsContract(SOURCE, text)).toContain(
      'observation: result field mixes verbatim and judge-authored ownership',
    );
  });
});

describe('an agent\'s results', () => {
  it('may not claim a standard output', () => {
    const text = PLAIN.replace(
      '> Explain the working tree.\n',
      '> Explain the working tree.\n\nResults:\n- `explained`: Coder explained. Output shall include `note: <standard output>`.\n',
    );
    expect(checkSourceGearsContract(SOURCE, text)).toEqual([
      "observe-3: only a script item's output is <standard output>",
    ]);
  });
});

describe('the prefix pass', () => {
  it('leaves every script item as it is', () => {
    // It moves the relay behind the instruction.
    const { text } = prefixPrompts(PLAIN);
    expect(text).not.toBe(PLAIN);
    expect(text).toContain(OBSERVE);
    expect(text).toContain(RECORD);
    expect(checkSourceGearsContract(SOURCE, text)).toEqual([]);
  });
});

describe('the shipped definitions', () => {
  it('state the marker, the verbatim item in every compile, the refusal and the kept output', () => {
    const text = definition('text2gears');
    expect(text).toContain('`` (`$`) `` or `` （`$`） ``');
    expect(text).toContain('authored command verbatim, in every compile.');
    expect(text).toContain('report a finding that names the step and the rule it breaks');
    expect(text).toContain('A script item shall declare at most one such property, by one name, and no agent\'s result shall carry that annotation.');
    expect(text).toContain("exactly `name='<token>'`, and such lines shall come before every other line of the command");
    expect(text).toContain('no quotation, comment, or here-document can contain them');
    expect(text).toContain('that same paragraph names the value by its placeholder, and it carries no other placeholder');
    expect(text).toContain('A Markdown escape resolves only in a placeholder');
    expect(text).toContain('A script item comes only from a command Source states');
    expect(text).toContain('with no output field but the one that keeps what it prints');
    expect(text).toContain("a condition on a command's kept output");
    expect(text).not.toContain('text2gears shall never emit this kind');

    const fsm = definition('gears2fsm');
    expect(fsm).toContain('`keepStdout?: true`: present, and literally `true`, exactly where the item declares an output property');
    expect(fsm).toContain('assign `output.stdout` unchanged to the typed context field named by that property');
    expect(fsm).toContain('unset until an arm assigns it, never initialized to the empty string');
    expect(fsm).toContain('verbatim but for the Markdown escapes of its placeholders');
    expect(fsm).toContain('so the machine neither quotes nor checks them');
    expect(fsm).toContain("a state whose prompt or nested call relays a kept output shall be guarded by `typeof context.<field> === 'string'`, never its truth or length");
    expect(fsm).not.toContain('text no output can equal');
  });
});
