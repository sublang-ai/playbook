// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ITEM_HEADING = /^###\s+([^\s]+)\s*$/;
const MARKDOWN_FENCE = /^```markdown\s*$/i;
const FENCE_END = /^```\s*$/;
const BLOCKQUOTE = /^>\s?(.*)$/;
const PLACEHOLDER = /<([A-Za-z_$#][A-Za-z0-9_$#-]*)>/g;
/** A placeholder with or without the Markdown escapes of its brackets. */
const ESCAPED_PLACEHOLDER = /\\?<([A-Za-z_$#][A-Za-z0-9_$#-]*)\\?>/g;
const RESULT_BULLET = /^-\s+`([A-Za-z_$][A-Za-z0-9_$]*)`:\s+(.+)$/;
const REQUIRED_FIELD = /^([A-Za-z_$][A-Za-z0-9_$]*)(?::\s*<([^>]+)>)?$/;
const ENGLISH_PLAYER = '[A-Z][A-Za-z0-9_-]*';
const RELAY_LINE = /^>/;
const BARE_RELAY = /^>\s+<[A-Za-z_$#][A-Za-z0-9_$#-]*>$/;
const TILING_LIMIT = 4096;
/** The command marker: a backticked `$` in ASCII or full-width parentheses. */
const COMMAND_MARKER = /[(（]\s*`\$`\s*[)）]/;
/** The quoted-relay marker: a backticked `>` in the same parentheses. */
const RELAY_MARKER = /[(（]\s*`>`\s*[)）]/;

/** Parenthesized code that opens as a milestone marker does, right or wrong. */
const MILESTONE_MARKER = /[(（]\s*`((?:[a-z]+\s+)?milestones?(?![\w-])[^`]*)`\s*[)）]/gi;
const MILESTONE_FORM = /^(complete|partial) milestone: ([a-z][a-z0-9-]*)$/;
const RELAY_FORM = 'relay milestones';
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** The first quotation, to its own closing mark; GEARS cannot write one that holds a `"`. */
const QUOTED_MEANING = /^[^"“「]*(?:"([^"]+)"|“([^”"]+)”|「([^」"]+)」)/;
/** The two fixed lines of slc/text2gears.md "Delivery milestones". */
const MILESTONE_LINE = /^When \[\[([^\]]+)\]\(#\1\)\] ends with (.+), `[^`]+` shall establish the (complete|partial) delivery milestone `([a-z][a-z0-9-]*)`, "([^"]+)", identified by (`[^`]+`(?:, `[^`]+`)*)\.$/;
const RELAY_LINE_FORM = /^`[^`]+` shall relay the delivery milestones of \[\[([^\]]+)\]\(#\1\)\]\.$/;

/**
 * The units the prefix pass moves or keeps: a quoted relay fragment is one
 * relay unit; in an instruction or prompt fragment, a paragraph of only quoted
 * lines is a relay unit, and the lines between relay units, without their
 * bounding blank lines, are one instruction unit that keeps its interior blank
 * lines. Each unit keeps its Source position for ordering.
 */
function fragmentUnits(fragment) {
  if (fragment.kind === 'relay') {
    return [{ kind: 'relay', start: fragment.start, lines: fragment.lines }];
  }
  const units = [];
  let from = -1;
  let to = -1;
  const flush = () => {
    if (from === -1) return;
    units.push({
      kind: 'instruction',
      start: fragment.start + from,
      lines: fragment.lines.slice(from, to),
    });
    from = -1;
  };
  for (let index = 0; index < fragment.lines.length; ) {
    let end = index;
    while (end < fragment.lines.length && fragment.lines[end] !== '') end++;
    const paragraph = fragment.lines.slice(index, end);
    if (paragraph.length > 0 && paragraph.every((line) => RELAY_LINE.test(line))) {
      flush();
      units.push({ kind: 'relay', start: fragment.start + index, lines: paragraph });
    } else if (paragraph.length > 0) {
      if (from === -1) from = index;
      to = end;
    }
    index = end + 1;
  }
  flush();
  return units;
}

/** Resolve Markdown escaping that is Source syntax rather than prompt content. */
function normalizePromptLine(line) {
  return line.replace(/\\([<>])/g, '$1');
}

/**
 * One line of a command, stated in Source or carried by a script item: a
 * Markdown escape resolves in a placeholder alone, and every other character,
 * such as the backslash of `\>`, is the shell's (slc/text2gears.md).
 */
function normalizeCommandLine(line) {
  return line.replace(ESCAPED_PLACEHOLDER, '<$1>');
}

/** Whether prose immediately introducing a Source blockquote makes `>` content. */
function introducesQuotedRelay(lines, start) {
  const context = [];
  for (let index = start - 1; index >= 0 && context.length < 4; index--) {
    const line = lines[index].trim();
    if (line === '') continue;
    if (line.startsWith('#') || line.startsWith('```')) break;
    context.unshift(line);
  }
  // The words around the marker are prose in any language.
  return RELAY_MARKER.test(context.join(' '));
}

/** Opens a CommonMark code fence, of backticks or tildes. */
const OPEN_FENCE = /^(`{3,}|~{3,})/;

/** Whether a line closes the fence: its character alone, at least as many times. */
function closesFence(line, fence) {
  return line.length >= fence.length && line === fence[0].repeat(line.length);
}

/**
 * The paragraphs of prose, outside headings, blockquotes and code fences. A
 * list item opens one of its own.
 */
function proseParagraphs(lines) {
  const paragraphs = [];
  let fence;
  let open;
  for (const [index, line] of lines.entries()) {
    if (fence !== undefined) {
      if (closesFence(line.trim(), fence)) fence = undefined;
      continue;
    }
    fence = OPEN_FENCE.exec(line.trim())?.[1];
    if (fence !== undefined || /^(?:\s*$|#|>)/.test(line)) {
      open = undefined;
      continue;
    }
    if (open === undefined || LIST_ITEM.test(line)) {
      open = { start: index, lines: [] };
      paragraphs.push(open);
    }
    open.lines.push(line.trim());
  }
  return paragraphs.map(({ start, lines: prose }) => ({
    start,
    end: start + prose.length,
    text: prose.join(' '),
  }));
}

function pastBlankLines(lines, from) {
  let index = from;
  while (index < lines.length && lines[index].trim() === '') index++;
  return index;
}

/**
 * The paragraphs that carry the command marker, each with the span of the
 * blockquote directly after it, empty where there is none.
 */
function commandSteps(lines) {
  return proseParagraphs(lines)
    .filter(({ text }) => COMMAND_MARKER.test(text))
    .map(({ start, end, text }) => {
      const from = pastBlankLines(lines, end);
      let to = from;
      while (to < lines.length && BLOCKQUOTE.test(lines[to])) to++;
      return { start, text, from, to };
    });
}

/** The fields a marked paragraph names for what its command prints. */
function keptFields(paragraph) {
  const tokens = [...normalizePromptLine(paragraph).matchAll(PLACEHOLDER)];
  return [...new Set(tokens.map((match) => placeholderField(match[1])))];
}

/**
 * Prompt fragments and marked commands authored explicitly in one free-form
 * playbook Source.
 */
export function sourcePromptFragments(sourceText) {
  const lines = sourceText.split('\n');
  const steps = commandSteps(lines);
  const fragments = [];
  for (let index = 0; index < lines.length; index++) {
    if (MARKDOWN_FENCE.test(lines[index])) {
      const start = index;
      const content = [];
      for (index++; index < lines.length && !FENCE_END.test(lines[index]); index++) {
        content.push(normalizePromptLine(lines[index]));
      }
      if (index >= lines.length) {
        throw new Error(`unclosed markdown instruction fence at line ${start + 1}`);
      }
      fragments.push({ kind: 'instruction', start, lines: content });
      continue;
    }

    if (!BLOCKQUOTE.test(lines[index])) continue;
    const start = index;
    const step = steps.find(({ from }) => from === start);
    const command = step !== undefined;
    const quotedRelay = !command && introducesQuotedRelay(lines, start);
    const content = [];
    while (index < lines.length) {
      const match = BLOCKQUOTE.exec(lines[index]);
      if (match === null) break;
      const line = command ? normalizeCommandLine(match[1]) : normalizePromptLine(match[1]);
      content.push(
        quotedRelay ? (line === '' ? '>' : `> ${line}`) : line,
      );
      index++;
    }
    index--;
    fragments.push({
      kind: command ? 'command' : quotedRelay ? 'relay' : 'prompt',
      start,
      lines: content,
      ...(command && { keeps: keptFields(step.text) }),
    });
  }
  return fragments.filter((fragment) => fragment.lines.length > 0);
}

/** Marked paragraphs that do not introduce exactly one command blockquote. */
function commandMarkerFindings(sourceText) {
  const lines = sourceText.split('\n');
  const findings = [];
  for (const { start, text, from, to } of commandSteps(lines)) {
    const step = `source command marked at line ${start + 1}`;
    if (RELAY_MARKER.test(text)) {
      findings.push(`${step} also carries the quoted-relay marker`);
    }
    if (keptFields(text).length > 1) {
      findings.push(`${step} names more than one placeholder for what it prints`);
    }
    if (from === to) {
      findings.push(`${step} has no blockquote stating the command`);
      continue;
    }
    if (to < lines.length && lines[to].trim() !== '') {
      // Markdown may render this line inside the blockquote.
      findings.push(`${step} has line ${to + 1} directly after its blockquote, without \`>\` or a blank line between`);
    }
    const next = pastBlankLines(lines, to);
    if (next < lines.length && BLOCKQUOTE.test(lines[next])) {
      findings.push(`${step} is followed by a second blockquote at line ${next + 1}`);
    }
  }
  return findings;
}

/** A line of a stated command that hands one placeholder to a variable. */
const ASSIGNED_PLACEHOLDER = new RegExp(`^[A-Za-z_][A-Za-z0-9_]*='${PLACEHOLDER.source}'$`);

/**
 * Placeholders of a stated command outside the assignment lines that open it.
 * Nothing precedes those lines, so no quotation, comment or here-document
 * can contain them.
 */
function misplacedPlaceholders(command) {
  const rest = command.findIndex((line) => !ASSIGNED_PLACEHOLDER.test(line));
  return rest === -1
    ? []
    : [...command.slice(rest).join('\n').matchAll(PLACEHOLDER)].map(([token]) => token);
}

/** What breaks the fixed form of a script item's results (slc/text2gears.md). */
function scriptResultFindings(item) {
  const findings = [];
  if (item.results.length !== 2 || item.results.some(({ guard }) => guard === 'needsBossReply')) {
    findings.push(
      `${item.id}: a script item has exactly two results, zero exit first, and no needsBossReply`,
    );
  }
  const fields = item.results.flatMap((result) => result.fields);
  if (new Set(fields.map(({ name }) => name)).size > 1) {
    findings.push(`${item.id}: a script item declares at most one output property`);
  }
  for (const { name } of fields.filter(({ stdout }) => !stdout)) {
    findings.push(`${item.id}: a script item's output property ${name} is not annotated <standard output>`);
  }
  return findings;
}

/** Required result fields and their ownership annotation. */
function resultFields(description) {
  const marker = description.indexOf('Output shall include');
  if (marker === -1) return [];
  const fields = [];
  for (const match of description.slice(marker).matchAll(/`([^`]+)`/g)) {
    const field = REQUIRED_FIELD.exec(match[1].trim());
    if (field === null) continue;
    const annotation = field[2]?.trim().toLowerCase();
    fields.push({
      name: field[1],
      verbatim: annotation === 'verbatim final text',
      ...(annotation === 'standard output' && { stdout: true }),
    });
  }
  return fields;
}

/** Player named by one delegated GEARS acting sentence. */
function actingPlayer(acting) {
  const prompted = new RegExp(
    `\\bCaptain shall prompt\\s+(${ENGLISH_PLAYER})\\b`,
  ).exec(acting)?.[1];
  if (prompted !== undefined) return prompted;
  return new RegExp(
    `\\bCaptain shall relay\\b.*?\\bto\\s+(${ENGLISH_PLAYER})\\b`,
  ).exec(acting)?.[1];
}

/** Minimal GEARS item surface needed for Source and relay-contract checks. */
export function parseGearsContract(gearsText) {
  const lines = gearsText.split('\n');
  const starts = [];
  for (let index = 0; index < lines.length; index++) {
    const heading = ITEM_HEADING.exec(lines[index]);
    if (heading !== null) starts.push({ index, id: heading[1] });
  }

  return starts.map((start, ordinal) => {
    const end = starts[ordinal + 1]?.index ?? lines.length;
    const section = lines.slice(start.index + 1, end);
    const firstQuote = section.findIndex((line) => BLOCKQUOTE.test(line));
    const acting = section.slice(0, Math.max(firstQuote, 0)).join(' ');
    // slc/text2gears.md "Script behaviors": fixed machine syntax, so the
    // clause stays in this exact English form in every source language. The
    // item is a script wherever the clause stands, and its command is every
    // quoted line, so nothing it could run goes unread.
    const script = section.some((line) =>
      !BLOCKQUOTE.test(line) && /\bCaptain shall run:/.test(line));
    let cursor = Math.max(firstQuote, 0);
    while (cursor < section.length && BLOCKQUOTE.test(section[cursor])) cursor++;
    const prompt = (script ? section : section.slice(0, cursor))
      .filter((line) => BLOCKQUOTE.test(line))
      .map((line) => BLOCKQUOTE.exec(line)[1])
      .map(script ? normalizeCommandLine : normalizePromptLine);
    const delegated = /\bCaptain shall (?:prompt\b|relay\b)/.test(acting);
    const player = actingPlayer(acting);
    const results = [];
    for (const line of section.slice(cursor)) {
      const bullet = RESULT_BULLET.exec(line);
      if (bullet === null) continue;
      results.push({
        guard: bullet[1],
        description: bullet[2],
        fields: resultFields(bullet[2]),
      });
    }
    return { id: start.id, ordinal, delegated, script, player, prompt, results };
  });
}

/** ASCII-only lowercase, so a non-ASCII letter never folds. */
function asciiLowerCase(text) {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * The parsed GEARS item a machine state cites by its `sourceItem`: the item
 * whose ID equals it ignoring ASCII letter case (DR-108 §4), so a machine
 * compiled with uppercase citations still cites a lowercase item heading.
 */
export function gearsItemFor(items, sourceItem) {
  const key = asciiLowerCase(sourceItem);
  return items.find((item) => asciiLowerCase(item.id) === key);
}

/**
 * Each GEARS item's own text: its heading's ID, its statement (the first
 * nonblank line, past an action item's `Parallel group:` label), and its body,
 * every line after the heading up to the next `##` or `###` heading.
 */
export function gearsItemBodies(gearsText) {
  const lines = gearsText.split('\n');
  const items = [];
  for (let index = 0; index < lines.length; index++) {
    const heading = ITEM_HEADING.exec(lines[index]);
    if (heading === null) continue;
    let end = index + 1;
    while (end < lines.length && !/^#{2,3}\s/.test(lines[end])) end++;
    const bodyLines = lines.slice(index + 1, end);
    const statement = bodyLines.find(
      (line) => line.trim() !== '' && !/^Parallel group:/.test(line),
    ) ?? '';
    items.push({ id: heading[1], statement, body: bodyLines.join('\n') });
  }
  return items;
}

/**
 * Whether one item body is an action item (DR-108 §2): its statement is
 * Captain's acting clause and a prompt blockquote follows it.
 */
function isActionBody({ statement, body }) {
  return /\bCaptain shall\b/.test(statement) &&
    body.split('\n').some((line) => BLOCKQUOTE.test(line));
}

/**
 * The action items of a GEARS package, parsed as `parseGearsContract` parses
 * them, in file order: the items a machine state cites, leaving out the
 * requirement and test items.
 */
export function gearsActionItems(gearsText) {
  const actionIds = new Set(
    gearsItemBodies(gearsText).filter(isActionBody).map(({ id }) => id),
  );
  return parseGearsContract(gearsText).filter(({ id }) => actionIds.has(id));
}

/** Canonical kebab-token to camel-field mapping from slc/link.md. */
function placeholderField(token) {
  if (token === '#') return 'irNumber';
  return token.replace(/-([A-Za-z0-9_$])/g, (_match, next) => next.toUpperCase());
}

/** First exact contiguous occurrence of `needle` in `haystack`. */
function fragmentIndex(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return -1;
  outer: for (let index = 0; index <= haystack.length - needle.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

/** Every start of an exact contiguous occurrence of `needle` in `haystack`. */
function fragmentIndices(haystack, needle) {
  const indices = [];
  if (needle.length === 0 || needle.length > haystack.length) return indices;
  outer: for (let index = 0; index <= haystack.length - needle.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    indices.push(index);
  }
  return indices;
}

/** Whether two line arrays are equal. */
function sameLines(left, right) {
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

/**
 * The prefix-first layout the prefix pass (slc/prefix.md) leaves: no relay
 * block precedes an instruction, and whole fragments taken in Source order
 * tile the prompt: their instruction units in the region before the trailing
 * relay blocks and their relay units among the trailing blocks, or in place
 * where the raw layout kept a relay beside instruction text, each unit
 * occurrence used once, with blank lines and bare relay lines free among the
 * trailing blocks. Before a unit stand exactly the one blank line the pass
 * leaves where a moved relay unit stood, exactly the authored blank lines
 * between it and a unit of its fragment that kept its place, or the boundary
 * Source composed before a fragment. Every tiling is returned as the multiset
 * of fragment texts it carries, for conservation; none means the prompt is
 * not in the prefix-first layout.
 */
function prefixFirstTilings(item, fragments, textIds) {
  const { prompt } = item;
  // The relay blocks the pass moves: blank-bounded runs of relay lines.
  const inBlock = prompt.map(() => false);
  for (let start = 0; start < prompt.length; start++) {
    let end = start;
    while (end < prompt.length && RELAY_LINE.test(prompt[end])) end++;
    if (end > start && (start === 0 || prompt[start - 1] === '') &&
      (end === prompt.length || prompt[end] === '')) inBlock.fill(true, start, end);
    start = Math.max(start, end);
  }
  const lastStatic = prompt.findLastIndex((line, index) => line !== '' && !inBlock[index]);
  if (inBlock.some((inside, index) => inside && index < lastStatic)) {
    return { tilings: [], overflow: false };
  }
  const statics = prompt.slice(0, lastStatic + 1);
  const tail = prompt.slice(lastStatic + 1);
  const free = (line) => line === '' || BARE_RELAY.test(line);
  // The static line after `unit` matched at the cursor across exactly `gap`
  // blank lines, or across any number where Source composed the boundary.
  const staticMatch = (line, unit, gap) => {
    let at = line;
    if (line > 0) {
      if (gap === null) {
        while (at < statics.length && statics[at] === '') at++;
      } else {
        for (let count = 0; count < gap; count++, at++) {
          if (statics[at] !== '') return -1;
        }
      }
    }
    return sameLines(statics.slice(at, at + unit.lines.length), unit.lines)
      ? at + unit.lines.length
      : -1;
  };
  // The tail line after `unit` matched at or after the cursor, past free lines.
  const tailMatch = (at, unit) => {
    for (let t = at; t + unit.lines.length <= tail.length; t++) {
      if (sameLines(tail.slice(t, t + unit.lines.length), unit.lines)) return t + unit.lines.length;
      if (!free(tail[t])) return -1;
    }
    return -1;
  };
  // Each reachable position — static line, tail line, whether the last unit
  // moved — with every multiset of fragment texts some path to it carries, as
  // sorted text ids.
  const keyOf = (state) => `${state.line} ${state.tail} ${Number(state.lastMoved)}`;
  let overflow = false;
  const merge = (states, state) => {
    const existing = states.get(keyOf(state));
    if (existing === undefined) {
      states.set(keyOf(state), state);
      return;
    }
    for (const list of state.lists) {
      if (existing.lists.size >= TILING_LIMIT && !existing.lists.has(list)) {
        overflow = true;
        break;
      }
      existing.lists.add(list);
    }
  };
  const withText = (list, id) =>
    (list === '' ? [id] : [...list.split(',').map(Number), id]).sort((left, right) => left - right).join(',');
  let reached = new Map();
  merge(reached, { line: 0, tail: 0, lastMoved: false, lists: new Set(['']) });
  fragments.forEach((fragment, index) => {
    const units = fragmentUnits(fragment);
    const next = new Map();
    for (const state of reached.values()) merge(next, { ...state, lists: new Set(state.lists) });
    let frontier = [...reached.values()];
    units.forEach((unit, position) => {
      const previous = units[position - 1];
      const advanced = [];
      for (const state of frontier) {
        // The blank lines before this unit: the pass's one after a moved unit,
        // the authored count after a unit of this fragment that stayed, and
        // Source's own composition before a fragment's first unit.
        const gap = state.lastMoved
          ? 1
          : position === 0
            ? null
            : unit.start - (previous.start + previous.lines.length);
        const line = staticMatch(state.line, unit, gap);
        if (unit.kind === 'instruction') {
          if (line >= 0) advanced.push({ ...state, line, lastMoved: false });
          continue;
        }
        const end = tailMatch(state.tail, unit);
        if (end >= 0) advanced.push({ ...state, tail: end, lastMoved: true });
        if (line >= 0) advanced.push({ ...state, line, lastMoved: false });
      }
      frontier = advanced;
    });
    for (const state of frontier) {
      const lists = new Set([...state.lists].map((list) => withText(list, textIds[index])));
      merge(next, { ...state, lists });
    }
    reached = next;
  });
  const ends = [...reached.values()].filter((state) =>
    state.line === statics.length && tail.slice(state.tail).every(free));
  return {
    tilings: [...new Set(ends.flatMap((state) => [...state.lists]))]
      .map((list) => (list === '' ? [] : list.split(',').map(Number))),
    overflow,
  };
}

/**
 * The Source-order layout: every complete occurrence of an authored fragment
 * the prompt carries admits an order-preserving Source attribution. An
 * occurrence inside a longer carried one belongs to that one, identical
 * fragments are alternative attributions of one occurrence, and only disjoint
 * occurrences order each other. slc's copy reads it the same way.
 */
function inSourceOrder(item, fragments) {
  const spans = new Map();
  for (const fragment of fragments) {
    for (const start of fragmentIndices(item.prompt, fragment.lines)) {
      const end = start + fragment.lines.length;
      const key = `${start}:${end}`;
      const span = spans.get(key) ?? { start, end, sourceStarts: [] };
      // Fragments arrive in Source order; identical matches are alternatives.
      span.sourceStarts.push(fragment.start);
      spans.set(key, span);
    }
  }
  const ordered = [...spans.values()].sort(
    (left, right) => left.start - right.start || right.end - left.end,
  );
  let furthestEnd = -1;
  let sourceFloor = -1;
  let completed = 0;
  const attributed = [];
  for (const span of ordered) {
    // A shorter match inside another carried fragment is that fragment's
    // content, not a second independently ordered occurrence.
    if (span.end <= furthestEnd) continue;
    furthestEnd = span.end;
    // Only disjoint earlier occurrences raise the floor; a crossing overlap
    // invents no order of the lines the two share.
    while (completed < attributed.length && attributed[completed].end <= span.start) {
      sourceFloor = Math.max(sourceFloor, attributed[completed].sourceStart);
      completed++;
    }
    // The earliest compatible attribution leaves every later choice open, so
    // none here means no order-preserving attribution exists.
    const sourceStart = span.sourceStarts.find((start) => start >= sourceFloor);
    if (sourceStart === undefined) return false;
    attributed.push({ end: span.end, sourceStart });
  }
  return true;
}

/** Non-overlapping contiguous occurrences of `needle` in `haystack`. */
function countFragment(haystack, needle) {
  let count = 0;
  for (let from = 0; from + needle.length <= haystack.length; ) {
    const at = fragmentIndex(haystack.slice(from), needle);
    if (at < 0) break;
    count++;
    from += at + needle.length;
  }
  return count;
}

/**
 * The deficit left by the best choice of one layout per item with a choice:
 * for each fragment text, how many authored fragments no chosen layout
 * supplies. The search is exact, memoized over the deficit still to cover.
 */
function residualDeficit(deficit, choices) {
  const total = (vector) => vector.reduce((sum, value) => sum + value, 0);
  const memo = new Map();
  const search = (depth, vector) => {
    if (depth === choices.length || total(vector) === 0) return vector;
    const key = `${depth}|${vector.join(',')}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    let best = vector;
    for (const alternative of choices[depth]) {
      const result = search(
        depth + 1,
        vector.map((value, id) => Math.max(0, value - alternative[id])),
      );
      if (total(result) < total(best)) best = result;
      if (total(best) === 0) break;
    }
    memo.set(key, best);
    return best;
  };
  return search(0, deficit);
}

/** Fields whose result contracts make the player's final text authoritative. */
export function verbatimFieldsFromGears(gearsText) {
  const fields = new Set();
  for (const item of parseGearsContract(gearsText)) {
    for (const result of item.results) {
      for (const field of result.fields) {
        if (field.verbatim) fields.add(field.name);
      }
    }
  }
  return fields;
}

/** Compare a linked runtime's field ownership with its GEARS annotations. */
export function checkLinkedVerbatimContract(gearsText, linkedFields) {
  const expected = verbatimFieldsFromGears(gearsText);
  const actual = new Set(linkedFields);
  const findings = [];
  for (const field of expected) {
    if (!actual.has(field)) findings.push(`linked runtime omits verbatim field ${field}`);
  }
  for (const field of actual) {
    if (!expected.has(field)) findings.push(`linked runtime invents verbatim field ${field}`);
  }
  return findings;
}

/** The milestones a Source marks, how many calls it relays, and unreadable markers. */
function sourceMilestones(sourceText) {
  const milestones = [];
  const findings = [];
  let relays = 0;
  // A declaration ends with its paragraph, or at the next marker.
  for (const { start, text } of proseParagraphs(sourceText.split('\n'))) {
    const markers = [...text.matchAll(MILESTONE_MARKER)];
    markers.forEach((marker, position) => {
      const at = `source milestone marker \`${marker[1]}\` at line ${start + 1}`;
      if (COMMAND_MARKER.test(text)) findings.push(`${at} shares a paragraph with a command marker`);
      if (marker[1] === RELAY_FORM) {
        relays++;
        return;
      }
      const form = MILESTONE_FORM.exec(marker[1]);
      if (form === null) {
        findings.push(`${at} is not \`complete milestone: <key>\`, \`partial milestone: <key>\` or \`${RELAY_FORM}\``);
        return;
      }
      const rest = text.slice(marker.index + marker[0].length, markers[position + 1]?.index);
      const meaning = QUOTED_MEANING.exec(rest);
      const identifiers = meaning === null ? [] :
        [...rest.slice(meaning.index + meaning[0].length).matchAll(ESCAPED_PLACEHOLDER)]
          .map((match) => placeholderField(match[1]));
      if (identifiers.length === 0) {
        findings.push(`${at} lacks its quoted meaning or a placeholder that identifies what was delivered`);
        return;
      }
      const repeated = identifiers.find((name, index) => identifiers.indexOf(name) !== index);
      if (repeated !== undefined) {
        findings.push(`${at} names ${repeated} more than once before its paragraph ends`);
        return;
      }
      milestones.push({ key: form[2], complete: form[1] === 'complete', meaning: meaning[1] ?? meaning[2] ?? meaning[3], identifiers });
    });
  }
  return { milestones, relays, findings };
}

/**
 * The delivery milestones a GEARS package declares and the nested calls it
 * relays, in the fixed form of slc/text2gears.md. `ending` is the outcome in
 * the item's words, `outcome` the declared guard it names for a delegated or
 * script item; a nested call states its condition in words alone.
 */
export function gearsMilestones(gearsText) {
  const milestones = [];
  const relays = [];
  for (const { id, statement } of gearsItemBodies(gearsText)) {
    const relay = RELAY_LINE_FORM.exec(statement);
    if (relay !== null) relays.push({ id, source: relay[1] });
    const line = MILESTONE_LINE.exec(statement);
    if (line === null) continue;
    milestones.push({
      id,
      source: line[1],
      ending: line[2],
      outcome: /^`([^`]+)`/.exec(line[2])?.[1],
      key: line[4],
      complete: line[3] === 'complete',
      meaning: line[5],
      identifiers: [...line[6].matchAll(/`([^`]+)`/g)].map((match) => match[1]),
    });
  }
  return { milestones, relays };
}

/**
 * What the checks below leave open about the outcome each milestone belongs to,
 * one line for each: Source names it in prose, which a person reads. A called
 * playbook's result is a condition in words in the package too, so there no
 * check of a machine compares it either, and only runs of the call do.
 */
export function unjudgedMilestones(gearsText) {
  const called = calledItems(gearsText);
  return gearsMilestones(gearsText).milestones.map(({ id, source, ending, key, meaning }) =>
    `${id}: read in Source that milestone ${key}, ${JSON.stringify(meaning)}, belongs where ${source} ends with ${ending.replace(/ \[\[[^\]]*\]\([^)]*\)\]/g, '')}` +
    (called.has(source) ? `; only runs of ${source} with this and every other ending show that the machine establishes it there alone` : ''));
}

const calledItems = (gearsText) => new Set(gearsItemBodies(gearsText)
  .filter(({ statement }) => /\bCaptain shall call playbook\b/.test(statement))
  .map(({ id }) => id));

/**
 * Source and GEARS declare the same milestones, each on an outcome that can.
 * One passage may cover several outcomes or calls, so the package may state a
 * declaration more often than Source, never less. Which of them Source meant
 * is left to `unjudgedMilestones`.
 */
function milestoneFindings(sourceText, gearsText) {
  const authored = sourceMilestones(sourceText);
  const compiled = gearsMilestones(gearsText);
  const findings = authored.findings;
  const items = gearsActionItems(gearsText);
  const calls = calledItems(gearsText);
  const verbatim = verbatimFieldsFromGears(gearsText);
  const text = ({ key, complete, meaning, identifiers }) =>
    `${complete ? 'complete' : 'partial'} milestone ${key}, ${JSON.stringify(meaning)}, identified by ${identifiers.join(', ')}`;
  const stated = compiled.milestones.map(text);
  const declared = authored.milestones.map(text);
  for (const milestone of declared) {
    const index = stated.indexOf(milestone);
    if (index < 0) findings.push(`source ${milestone} was dropped or changed`);
    else stated.splice(index, 1);
  }
  for (const milestone of compiled.milestones) {
    if (!declared.includes(text(milestone))) {
      findings.push(`${milestone.id}: ${text(milestone)} is not the source's`);
    }
    const at = `${milestone.id}: milestone ${milestone.key}`;
    if (new Set(milestone.identifiers).size !== milestone.identifiers.length) {
      findings.push(`${at} repeats an identifying value`);
    }
    for (const name of milestone.identifiers) {
      if (verbatim.has(name)) findings.push(`${at} is identified by ${name}, which is a whole final text`);
    }
    if (calls.has(milestone.source)) continue;
    const item = items.find(({ id }) => id === milestone.source);
    const guards = item?.script ? item.results.slice(0, 1) : item?.delegated ? item.results : undefined;
    if (guards === undefined) {
      findings.push(`${at} cites ${milestone.source}, which is no delegated, script or nested-call item`);
      continue;
    }
    const outcome = guards.find(({ guard }) => guard === milestone.outcome);
    if (outcome === undefined) {
      findings.push(`${at} names no ${item.script ? 'zero-exit' : 'declared'} outcome of ${milestone.source}`);
      continue;
    }
    // The runtime takes a delegated outcome's milestone only from what that
    // outcome's own reply returned, and a script's from whatever is retained.
    // An output the script keeps on its nonzero exit alone is an earlier
    // failed attempt's.
    const own = outcome.fields.map(({ name }) => name);
    const kept = item.results.flatMap(({ fields }) => fields.map(({ name }) => name));
    for (const name of milestone.identifiers) {
      if (own.includes(name) || (item.script && !kept.includes(name))) continue;
      findings.push(`${at} is identified by ${name}, which \`${milestone.outcome}\` does not return`);
    }
  }
  if (compiled.relays.length < authored.relays || (authored.relays === 0 && compiled.relays.length > 0)) {
    findings.push(`source relays the milestones of ${authored.relays} call(s), the package of ${compiled.relays.length}`);
  }
  for (const { id, source } of compiled.relays) {
    if (!calls.has(source)) findings.push(`${id}: relays the milestones of ${source}, which is no nested-call item`);
  }
  return findings;
}

/**
 * A compiled machine annotates exactly the milestones and relays its GEARS
 * declares. `context` is what each `invoke.input` is read with, to learn the
 * item its state cites. It reads declarations and evaluates no guard, so it
 * takes a script arm for the zero-exit one, and of a called playbook's arms it
 * says only that one of them carries the milestone: only a run shows which arm
 * it is, as `unjudgedMilestones` says of the latter.
 */
export function checkMachineMilestones(gearsText, machine, context = {}) {
  const { milestones, relays } = gearsMilestones(gearsText);
  const items = parseGearsContract(gearsText);
  const text = ({ source, outcome, key, complete, meaning, identifiers }) =>
    `${source}${outcome === undefined ? '' : ` ${outcome}`}: ${complete ? 'complete' : 'partial'} milestone ${key}, ${JSON.stringify(meaning)}, identified by ${identifiers.join(', ')}`;
  const annotated = new Set();
  const visit = (config) => {
    for (const invoke of [config.invoke ?? []].flat()) {
      const input = typeof invoke.input === 'function' ? invoke.input({ context }) : invoke.input;
      const item = gearsItemFor(items, input?.sourceItem ?? '');
      const source = item?.id ?? input?.sourceItem;
      if (config.meta?.playbook?.delivery?.relay === true) annotated.add(`${source}: relay`);
      for (const arm of [invoke.onDone ?? []].flat()) {
        const actions = [arm?.actions ?? []].flat();
        const accepted = actions.find((action) => action?.type === 'playbook.acceptedOutcome');
        for (const { type, params } of actions) {
          if (type !== 'playbook.deliveryMilestone') continue;
          annotated.add(text({
            ...params,
            source,
            outcome: accepted?.params.acceptedOutcome ?? (item?.script ? item.results[0]?.guard : undefined),
            identifiers: params.identifiers.map(({ name }) => name),
          }));
        }
      }
    }
    Object.values(config.states ?? {}).forEach(visit);
  };
  visit(machine.config);
  const called = new Set(items.filter(({ delegated, script }) => !delegated && !script).map(({ id }) => id));
  const declared = new Set([
    ...milestones.map((milestone) => text(called.has(milestone.source) ? { ...milestone, outcome: undefined } : milestone)),
    ...relays.map(({ source }) => `${source}: relay`),
  ]);
  return [
    ...[...declared].filter((entry) => !annotated.has(entry)).map((entry) => `machine omits ${entry}`),
    ...[...annotated].filter((entry) => !declared.has(entry)).map((entry) => `machine invents ${entry}`),
  ];
}

/**
 * Deterministic conservation checks at the Source -> GEARS seam.
 *
 * Semantic item partitioning remains the compiler's judgment, but authored
 * fragments, their order, literal quote markers, and ownership of relayed
 * player output are mechanically decidable and checked here. So is a marked
 * command: exactly one script item carries it whole, and keeps what it prints
 * exactly where the marked paragraph names that value; no other item is a
 * script. So are the delivery
 * milestones Source marks.
 */
export function checkSourceGearsContract(sourceText, gearsText) {
  const authored = sourcePromptFragments(sourceText);
  const commands = authored.filter(({ kind }) => kind === 'command');
  const fragments = authored.filter(({ kind }) => kind !== 'command');
  const items = parseGearsContract(gearsText);
  const findings = [...commandMarkerFindings(sourceText), ...milestoneFindings(sourceText, gearsText)];
  // Each marked command takes one script item that is that command and
  // nothing else.
  const stated = new Set();
  const keptBy = ({ results }) => [...new Set(
    results.flatMap(({ fields }) => fields.filter(({ stdout }) => stdout).map(({ name }) => name)))];
  for (const command of commands) {
    const step = `source command at line ${command.start + 1}`;
    if (command.lines.every((line) => line.trim() === '')) {
      findings.push(`${step} is empty`);
      continue;
    }
    for (const token of misplacedPlaceholders(command.lines)) {
      findings.push(`${step}: placeholder ${token} is not on an opening line \`name='${token}'\``);
    }
    // The same command stated twice may keep its output under two names.
    const carriers = items.filter((candidate) =>
      candidate.script && !stated.has(candidate) && sameLines(candidate.prompt, command.lines));
    const item = carriers.find((candidate) => sameLines(keptBy(candidate), command.keeps)) ?? carriers[0];
    if (item === undefined) {
      findings.push(`${step} is not the whole blockquote of a \`Captain shall run:\` item`);
      continue;
    }
    stated.add(item);
    for (const field of command.keeps) {
      if (!keptBy(item).includes(field)) {
        findings.push(`${item.id}: no result keeps ${field}: a placeholder beside a command's marker names what the command prints`);
      }
    }
    for (const field of keptBy(item)) {
      if (!command.keeps.includes(field)) {
        findings.push(`${item.id}: keeps ${field}, which the source does not name where it marks the command`);
      }
    }
  }
  for (const item of items) {
    if (!item.script) {
      if (item.results.some(({ fields }) => fields.some(({ stdout }) => stdout))) {
        findings.push(`${item.id}: only a script item's output is <standard output>`);
      }
      continue;
    }
    findings.push(...scriptResultFindings(item));
    if (!stated.has(item)) {
      findings.push(`${item.id}: is a script item, but the source marks no such command`);
    }
  }
  // A fragment's text id is the index of the first fragment authored with it.
  const texts = fragments.map((fragment) => JSON.stringify(fragment.lines));
  const textIds = texts.map((text) => texts.indexOf(text));
  const ids = [...new Set(textIds)];
  // DR-065 §3: every item but a script, which has no prompt, is accepted in
  // the Source-order layout or in the prefix-first one.
  const prompted = items.filter(({ script }) => !script);
  const ordered = prompted.map((item) => inSourceOrder(item, fragments));
  const prefixFirst = prompted.map((item) => prefixFirstTilings(item, fragments, textIds));
  // Each item carries the fragments of one layout it is accepted in: those
  // it carries contiguously in Source order, or one prefix-first tiling. An
  // item accepted in neither is reported and carries its contiguous ones.
  // The layouts are chosen so that the items together supply each authored
  // text as many times as Source authors it — one occurrence never stands
  // for two authored fragments.
  const layouts = prompted.map((item, index) => {
    const contiguous = ids.map((id) => countFragment(item.prompt, fragments[id].lines));
    const tilings = prefixFirst[index].tilings
      .map((tiling) => ids.map((id) => tiling.filter((textId) => textId === id).length));
    if (tilings.length === 0) return [contiguous];
    return ordered[index] ? [contiguous, ...tilings] : tilings;
  });
  const deficit = ids.map((id, position) => Math.max(0,
    textIds.filter((textId) => textId === id).length -
      layouts
        .filter((layout) => layout.length === 1)
        .reduce((sum, [only]) => sum + only[position], 0)));
  const residual = residualDeficit(deficit, layouts.filter((layout) => layout.length > 1));
  const relayedFields = new Set(
    fragments
      .filter((fragment) => fragment.kind === 'relay')
      .flatMap((fragment) =>
        fragment.lines.flatMap((line) =>
          [...line.matchAll(PLACEHOLDER)].map((match) =>
            placeholderField(match[1]),
          ),
        ),
      ),
  );
  const allPromptLines = new Set(
    fragments.flatMap((fragment) => fragment.lines.filter((line) => line !== '')),
  );

  ids.forEach((id, position) => {
    const missing = residual[position];
    if (missing === 0) return;
    const indexes = textIds.flatMap((textId, index) => (textId === id ? [index] : []));
    for (const index of indexes.slice(-missing)) {
      const fragment = fragments[index];
      findings.push(
        `source ${fragment.kind} fragment at line ${fragment.start + 1} was dropped or changed`,
      );
    }
  });

  prompted.forEach((item, index) => {
    if (!ordered[index]) {
      if (prefixFirst[index].overflow) {
        findings.push(`${item.id}: prompt admits more tilings than the checker verifies`);
      }
      if (prefixFirst[index].tilings.length === 0) {
        findings.push(`${item.id}: authored prompt fragments are out of Source order`);
      }
    }

    for (const line of item.prompt) {
      if (line === '' || allPromptLines.has(line)) continue;
      if (BARE_RELAY.test(line)) continue;
      findings.push(`${item.id}: prompt line is not an authored fragment: ${JSON.stringify(line)}`);
    }
  });

  const producers = new Map();
  for (const item of items) {
    for (const result of item.results) {
      for (const field of result.fields) {
        const entries = producers.get(field.name) ?? [];
        entries.push({
          itemId: item.id,
          ordinal: item.ordinal,
          delegated: item.delegated,
          verbatim: field.verbatim,
        });
        producers.set(field.name, entries);
      }
    }
  }

  for (const [field, entries] of producers) {
    if (entries.some((entry) => entry.verbatim) && entries.some((entry) => !entry.verbatim)) {
      findings.push(`${field}: result field mixes verbatim and judge-authored ownership`);
    }
  }

  const reported = new Set();
  for (const item of items) {
    // A script blockquote is shell text no agent ever reads, so a placeholder
    // there binds the command to its target rather than relaying player text
    // into a prompt; the literal quote marker does not apply to it.
    if (item.script) continue;
    for (const line of item.prompt) {
      // A line the Source authored keeps the Source's own form — a command
      // that compares the value as a single-quoted shell word, for instance —
      // so the marker is owed only by a line the compiler composed.
      if (allPromptLines.has(line)) continue;
      for (const match of line.matchAll(PLACEHOLDER)) {
        const field = placeholderField(match[1]);
        if (!relayedFields.has(field)) continue;
        const key = `${item.id}:${field}`;
        if (!line.startsWith('> ') && !reported.has(`quote:${key}`)) {
          findings.push(`${item.id}: relayed player field ${field} lacks a literal quote marker`);
          reported.add(`quote:${key}`);
        }
      }
    }
  }

  return findings;
}

async function main(argv) {
  if (argv.length !== 2) {
    throw new Error('usage: check-slc-source-gears.mjs <source.md> <gears.md>');
  }
  const [sourcePath, gearsPath] = argv.map((path) => resolve(path));
  const [source, gears] = await Promise.all([
    readFile(sourcePath, 'utf8'),
    readFile(gearsPath, 'utf8'),
  ]);
  const findings = checkSourceGearsContract(source, gears);
  if (findings.length === 0) {
    for (const line of unjudgedMilestones(gears)) process.stdout.write(`not judged: ${line}\n`);
    return;
  }
  for (const finding of findings) process.stderr.write(`${finding}\n`);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] === undefined ? undefined : resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
