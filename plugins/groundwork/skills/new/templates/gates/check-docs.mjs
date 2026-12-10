// Usage: node scripts/check-docs.mjs [docs dir, default docs]
// The docs gate: every spec and plan states its state, and that state agrees with its boxes, its same-named spec
// and the handoff. A plan in progress says where to resume, finished work names a commit, ledger ids and ADR
// numbers are used once, ledger rows stay short, the files read every session stay small, and no spec or plan
// escapes to docs/superpowers. Any failure -> exit 1, no docs dir -> exit 2. A hash git cannot find only warns
// (exit 0): a rewrite or a sibling repo is no reason to stop a commit, and neither are closed plans piling up in
// docs/plans (they warn past CLOSED_PLANS_MAX).
// Text is read as latin1 (one character per byte, as the bash version ran under LC_ALL=C) and every line that
// carries a file name or file bytes is written back as bytes. Exports for trunk: outsideFences, BOX, stateOf.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { SetupError, capture, isMain, slash } from './lib/proc.mjs';
import { SPACE, fromBytes, latin1Of, lines, listNames, writeBytes } from './lib/text.mjs';

const HANDOFF_MAX = 10240;
const STATUS_MAX = 10240;
/** The size a CLAUDE.md may reach, and an umbrella root's, which every repo session loads too. */
export const CLAUDE_MAX = 20480;
export const UMBRELLA_CLAUDE_MAX = 10240;
const LEDGER_MAX = 51200;
const CLOSED_PLANS_MAX = 10; // past this, closed plans bury the open ones in docs/plans
const LEDGER_ROW_MAX = 300; // code points after the id
const STATE_LINES = 15;
const ROW_FIX = 'keep the current state and an evidence pointer, the history is in git log';

const LEDGER_ROW = /^\| (DEF|UX|REQ|SEC|DEBT)-[0-9]+ /;
// A list item that opens a checkbox, before what is inside; [:space:] spelt out, ASCII, no flags.
export const BOX = '[ \\t\\n\\v\\f\\r]*([-*+]|[0-9]+[.)])[ \\t\\n\\v\\f\\r]+\\[';
const BOX_OPEN = new RegExp(`^${BOX} \\]`);
const BOX_CHECKED = new RegExp(`^${BOX}[xX]\\]`);
const STATE = /^>? ?Status: *(draft|approved|active|done|dropped|superseded)/;
const NO_SPACES = new RegExp(`${SPACE}+`);

/**
 * The lines outside code blocks. Only a bare fence of the same kind, at least as long as the opening one, closes
 * the block, so a four-backtick block can quote a three-backtick line. A backtick in the info string makes it
 * inline code, not a fence (CommonMark). Only leading spaces are stripped before a fence is looked for.
 * @param {string[]} input  from text.mjs lines()
 * @returns {{kept: {n: number, text: string}[], unclosed: number|null}}  n is 1-based; unclosed = the line a
 *   fence that never closes opened on
 */
export function outsideFences(input) {
  const kept = [];
  let open = 0;
  let opened = '';
  let start = 0;
  input.forEach((text, i) => {
    const line = text.replace(/^ +/, '');
    let kind = '';
    let length = 0;
    const ticks = /^`{3,}/.exec(line);
    if (ticks !== null) {
      if (!line.slice(ticks[0].length).includes('`')) {
        kind = '`';
        length = ticks[0].length;
      }
    } else {
      const tildes = /^~{3,}/.exec(line);
      if (tildes !== null) {
        kind = '~';
        length = tildes[0].length;
      }
    }
    if (kind !== '') {
      if (open === 0) {
        open = length;
        opened = kind;
        start = i + 1;
      } else if (kind === opened && length >= open && /^(`+|~+)[ \t]*$/.test(line)) {
        open = 0;
      }
      return;
    }
    if (open === 0) kept.push({ n: i + 1, text });
  });
  return { kept, unclosed: open === 0 ? null : start };
}

/**
 * The state of a document, like done (2026-11-05, abc1234): the text after its Status: marker in the first 15
 * lines, minus trailing blanks; null when none of them has one.
 * @param {string[]} input
 * @returns {string|null}
 */
export function stateOf(input) {
  for (const line of input.slice(0, STATE_LINES)) {
    if (STATE.test(line)) return line.replace(/^>? ?Status: */, '').replace(/[ \t\v\f\r]+$/, '');
  }
  return null;
}

const isClosed = (state) => state !== null && /^(done|dropped|superseded)/.test(state);

// Eight digits starting 19 or 20 read as a date. A 7-digit hash stays one: 4% of short hashes are all digits.
const isHash = (token) => /^([A-Za-z0-9_-]+@)?[0-9a-f]{7,40}$/.test(token) && !/^(19|20)[0-9]{6}$/.test(token);

function statOf(file) {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}
const isDir = (file) => statOf(file)?.isDirectory() === true;
const isFile = (file) => statOf(file)?.isFile() === true;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The state of one run: where the docs are, what is printed (text, or a hash check still pending) in walk order.
function newGate(docs) {
  const umbrella = path.resolve(docs, '..');
  return {
    docs,
    shown: latin1Of(slash(docs)),
    umbrella,
    entries: [],
    fails: 0,
    closedPlans: 0,
    files: new Map(),
  };
}

function fail(g, shown, why) {
  g.entries.push(`FAIL ${shown}: ${why}\n`);
  g.fails += 1;
}

const warn = (g, shown, why) => g.entries.push(`WARN ${shown}: ${why}\n`);

// A file as {lines} (latin1 text, CR per line and a first-line BOM dropped) or {code} when it cannot be read.
function readDoc(g, file) {
  if (!g.files.has(file)) {
    try {
      g.files.set(file, { lines: lines(fromBytes(readFileSync(file))) });
    } catch (err) {
      if (typeof err.code !== 'string') throw err;
      g.files.set(file, { code: err.code });
    }
  }
  return g.files.get(file);
}

// The doc's lines, or null after a named FAIL for the file.
function linesOrFail(g, shown, file) {
  const doc = readDoc(g, file);
  if (doc.code === undefined) return doc.lines;
  fail(g, shown, `cannot read it (${doc.code})`);
  return null;
}

// The names in <docs>/<sub> matching re, byte order; a folder that is not there lists nothing.
function namesIn(g, sub, re) {
  try {
    return listNames(path.join(g.docs, sub), re);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    if (typeof err.code !== 'string') throw err;
    fail(g, `${g.shown}/${sub}`, `cannot read it (${err.code})`);
    return [];
  }
}

// Queues the check of one hash. The token is <hash>, or <repo>@<hash> for the sibling folder <umbrella>-<repo>.
// Anything else is no hash. No such folder: no check.
function queueHash(g, shown, token) {
  let target = g.docs;
  if (token.includes('@')) {
    target = path.join(g.umbrella, `${path.basename(g.umbrella)}-${token.slice(0, token.indexOf('@'))}`);
    if (!isDir(target)) return;
  }
  g.entries.push({ shown, token, target, hash: token.slice(token.lastIndexOf('@') + 1), missing: false });
}

// Finished work names a commit, like done (date, hash) in a document or a ledger row.
function checkNamedCommit(g, shown, word, text, label = word) {
  const at = text.indexOf(word);
  let inner = at < 0 ? text : text.slice(at + word.length);
  if (inner.startsWith(' ')) inner = inner.slice(1);
  if (inner.startsWith('(')) inner = inner.slice(1);
  const close = inner.indexOf(')');
  if (close >= 0) inner = inner.slice(0, close);
  const tokens = inner.replaceAll('..', ' ').replaceAll('`', '').replaceAll(',', ' ').split(NO_SPACES);
  let found = false;
  for (const token of tokens) {
    if (token === '' || !isHash(token)) continue;
    found = true;
    queueHash(g, shown, token);
  }
  if (!found) fail(g, shown, `${label} names no commit hash`);
}

function checkTitleHashes(g, shown, kept) { // the last code of a heading that ends in code
  for (const { text } of kept) {
    const heading = /^#.*`([^`]+)`[ \t\n\v\f\r]*$/s.exec(text);
    if (heading === null) continue;
    const token = heading[1]; // as the bash read kept it: blanks inside the span stay, so ` abc1234 ` is no hash
    if (isHash(token)) queueHash(g, shown, token);
  }
}

function checkDonePlan(g, shown, fences) {
  const open = fences.kept.filter((l) => BOX_OPEN.test(l.text)).map((l) => l.n);
  if (open.length > 0) fail(g, shown, `finished plan has open boxes on lines: ${open.join(' ')}`);
  if (fences.unclosed !== null) {
    fail(g, shown, `finished plan has a code block from line ${fences.unclosed} that never closes; it can hide open boxes`);
  }
}

function checkPlan(g, shown, input, state) {
  const fences = outsideFences(input);
  const count = (re) => fences.kept.filter((l) => re.test(l.text)).length;
  if (state.startsWith('done')) {
    checkDonePlan(g, shown, fences);
  } else if (state.startsWith('active')) {
    if (!input.slice(0, STATE_LINES).some((l) => l.includes('Resume at:'))) {
      fail(g, shown, `plan in progress has no Resume at: line in the first ${STATE_LINES} lines`);
    }
    if (count(BOX_OPEN) === 0 && count(BOX_CHECKED) > 0) {
      warn(g, shown, 'no open box left; close the plan (done) in the next commit');
    }
  } else if (state.startsWith('draft') || state.startsWith('approved')) {
    if (count(BOX_CHECKED) > 0) fail(g, shown, 'has checked boxes, so the work started; set Status: active and Resume at:');
  }
  checkTitleHashes(g, shown, fences.kept);
}

// A plan's spec: the same name, or the same topic when written on different days and the topic names one of each.
function specOf(g, planName, specNames, planNames) {
  const stem = planName.replace(/\.md$/, '');
  if (isFile(path.join(g.docs, 'specs', `${stem}-design.md`))) return `${stem}-design.md`;
  const topic = escapeRegex(latin1Of(stem).replace(/^[0-9]{4}-[0-9]{2}-[0-9]{2}-/, ''));
  const dated = (suffix) => new RegExp(`^.{4}-.{2}-.{2}-${topic}${suffix}$`, 's');
  const specs = specNames.filter((n) => dated('-design\\.md').test(latin1Of(n)));
  const plans = planNames.filter((n) => dated('\\.md').test(latin1Of(n)));
  return specs.length === 1 && plans.length === 1 ? specs[0] : null;
}

// A plan and its spec close together, in one commit. A dropped or replaced plan may leave its spec open;
// a closed spec of any kind leaves nothing for its plan to build.
function checkPair(g, shown, planName, state, specNames, planNames) {
  const spec = specOf(g, planName, specNames, planNames);
  if (spec === null) return;
  const doc = readDoc(g, path.join(g.docs, 'specs', spec));
  const specState = doc.code === undefined ? stateOf(doc.lines) : null;
  const specShown = `${g.shown}/specs/${latin1Of(spec)}`;
  if (state.startsWith('done') && !isClosed(specState)) fail(g, specShown, 'its plan is done, so close this spec in the same commit');
  if (isClosed(specState) && !isClosed(state)) {
    fail(g, shown, `its spec is ${specState.split(/[ (]/)[0]}, so close this plan in the same commit`);
  }
}

function checkMax(g, shown, file, max, what) {
  const stat = statOf(file);
  if (stat !== null && stat.isFile() && stat.size > max) fail(g, shown, `over ${max} bytes; ${what}`);
}

// Section 1 of the handoff comes first when /groundwork:new resumes, so its Start at must not send a session to
// closed work. Details may point anywhere: it names an owner doc. A line with no Start at counts whole.
function checkHandoff(g) {
  const file = path.join(g.docs, 'plans', 'handoff.md');
  if (!isFile(file)) return;
  const shown = `${g.shown}/plans/handoff.md`;
  checkMax(g, shown, file, HANDOFF_MAX, 'move what stays true to the status board');
  const input = linesOrFail(g, shown, file);
  if (input === null) return;
  const pointers = new Set();
  let on = false;
  for (const line of input) {
    if (line.startsWith('## ')) on = line.startsWith('## 1.');
    if (!on) continue;
    const text = line.replace(/^.*Start at:/s, '').replace(/Details:.*$/s, '');
    for (const m of text.matchAll(/(docs\/)?plans\/[^ \t\n\v\f\r`),]+\.md/g)) pointers.add(m[0]);
  }
  for (const pointer of [...pointers].sort()) {
    const name = Buffer.from(pointer.slice(pointer.lastIndexOf('/') + 1), 'latin1').toString('utf8');
    const plan = path.join(g.docs, 'plans', name);
    if (!isFile(plan)) continue;
    const doc = readDoc(g, plan);
    const state = doc.code === undefined ? stateOf(doc.lines) : null;
    if (isClosed(state)) fail(g, shown, `section 1 points at ${pointer}, which is ${state.split(/[ (]/)[0]}`);
  }
}

// Every session loads CLAUDE.md, and an umbrella's is loaded in each of its repos too.
function checkClaudeMd(g) {
  const file = path.join(g.umbrella, 'CLAUDE.md');
  if (!isFile(file)) return;
  const shown = latin1Of(slash(file));
  const input = linesOrFail(g, shown, file);
  if (input === null) return;
  if (input.some((l) => l.startsWith('## Repo map'))) {
    checkMax(g, shown, file, UMBRELLA_CLAUDE_MAX, "shorten the table values and shared rules; repo rules belong in that repo's CLAUDE.md");
  } else {
    checkMax(g, shown, file, CLAUDE_MAX, 'move procedures to docs/runbooks and drop Mistakes log lines whose trap is gone');
  }
}

// The ids that appear more than once in rows, as the bash `sort | uniq -d` listed them.
function repeated(items) {
  const seen = new Map();
  for (const item of items) seen.set(item, (seen.get(item) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([item]) => item).sort();
}

// The second-last field of a ledger row: its state.
const statusOf = (row) => {
  const fields = row.split('|');
  return fields[fields.length - 2];
};

function checkLedger(g) {
  const file = path.join(g.docs, 'ledger.md');
  if (!isFile(file)) return;
  const shown = `${g.shown}/ledger.md`;
  const input = linesOrFail(g, shown, file);
  if (input === null) return;
  const rows = input.filter((l) => LEDGER_ROW.test(l));
  const archived = [];
  for (const name of namesIn(g, 'archive', /^ledger-closed-.*\.md$/s)) {
    const other = linesOrFail(g, `${g.shown}/archive/${latin1Of(name)}`, path.join(g.docs, 'archive', name));
    if (other !== null) archived.push(...other.filter((l) => LEDGER_ROW.test(l)));
  }
  const twice = repeated([...rows, ...archived].map((l) => LEDGER_ROW.exec(l)[0]));
  if (twice.length > 0) {
    fail(g, shown, `ids used twice across the ledger and its archive: ${twice.map((id) => id.replace(/[| ]/g, '')).join(' ')}`);
  }
  for (const row of rows) {
    const status = statusOf(row);
    if (/^ *done/.test(status)) checkNamedCommit(g, shown, 'done', status, row.split('|')[1].replaceAll(' ', ''));
  }
  for (const row of rows) {
    const head = LEDGER_ROW.exec(row)[0];
    const rest = Buffer.from(row.slice(head.length), 'latin1').toString('utf8');
    if ([...rest].length >= LEDGER_ROW_MAX) fail(g, shown, `${head.slice(2, -1)} row is over ${LEDGER_ROW_MAX} characters; ${ROW_FIX}`);
  }
  if (statOf(file).size <= LEDGER_MAX) return;
  if (rows.some((row) => /^ *(done|dropped)/.test(statusOf(row)))) {
    fail(g, shown, `over ${LEDGER_MAX} bytes; move finished rows to docs/archive/`);
  } else {
    warn(g, shown, `over ${LEDGER_MAX} bytes with every row open`);
  }
}

// ADR numbers are ids too: two sessions that each take the next number leave two decisions on one id.
function checkAdrNumbers(g) {
  const twice = repeated(namesIn(g, 'adr', /^[0-9]{4}-.*\.md$/s).map((name) => name.slice(0, 4)));
  if (twice.length > 0) fail(g, `${g.shown}/adr`, `ADR numbers used twice: ${twice.join(' ')}`);
}

// Specs, then plans, byte order: each document's state, then what that state asks of it.
function walkDocs(g) {
  const specNames = namesIn(g, 'specs', /\.md$/);
  const planNames = namesIn(g, 'plans', /\.md$/);
  for (const [sub, names] of [['specs', specNames], ['plans', planNames]]) {
    for (const name of names) {
      if (name === 'handoff.md' || name === 'status.md') continue;
      const shown = `${g.shown}/${sub}/${latin1Of(name)}`;
      const input = linesOrFail(g, shown, path.join(g.docs, sub, name));
      if (input === null) continue;
      const state = stateOf(input);
      if (state === null) {
        fail(g, shown, `no Status: line in the first ${STATE_LINES} lines`);
        continue;
      }
      if (state.startsWith('done')) checkNamedCommit(g, shown, 'done', state);
      if (sub === 'plans') {
        checkPlan(g, shown, input, state);
        checkPair(g, shown, name, state, specNames, planNames);
        if (isClosed(state)) g.closedPlans += 1;
      }
    }
  }
  if (g.closedPlans > CLOSED_PLANS_MAX) {
    warn(g, `${g.shown}/plans`, `${g.closedPlans} closed plans; at the next release git mv closed specs and plans to ${g.shown}/archive/`);
  }
}

// One shallow check per target, one cat-file run per target fed every pending hash.
function resolveHashes(entries) {
  const byTarget = new Map();
  for (const entry of entries) {
    if (typeof entry === 'string') continue;
    byTarget.set(entry.target, [...(byTarget.get(entry.target) ?? []), entry]);
  }
  for (const [target, pending] of byTarget) {
    if (!notShallow(target)) continue;
    const input = pending.map((entry) => `${entry.hash}^{commit}\n`).join('');
    const out = fromBytes(capture('git', ['-C', target, 'cat-file', '--batch-check=%(objecttype)'], { trusted: true, input }).stdout);
    const types = out.split('\n');
    pending.forEach((entry, i) => {
      entry.missing = types[i] !== 'commit';
    });
  }
}

// True only when git says the target is a complete repository; anything else (no git, no repository, a shallow
// clone) means no check for it.
function notShallow(target) {
  try {
    const r = capture('git', ['-C', target, 'rev-parse', '--is-shallow-repository'], { trusted: true });
    return fromBytes(r.stdout).trim() === 'false';
  } catch (err) {
    if (err instanceof SetupError) return false;
    throw err;
  }
}

function printable(entry) {
  if (typeof entry === 'string') return entry;
  return entry.missing ? `WARN ${entry.shown}: ${entry.token} not found\n` : '';
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  const docs = argv[0] || 'docs';
  if (!isDir(docs)) {
    writeBytes(process.stderr, `check-docs: ${latin1Of(slash(docs))} is not a directory\n`);
    return 2;
  }
  const g = newGate(docs);
  walkDocs(g);
  checkHandoff(g);
  checkMax(g, `${g.shown}/plans/status.md`, path.join(docs, 'plans', 'status.md'), STATUS_MAX, 'move procedures to docs/runbooks');
  checkClaudeMd(g);
  checkLedger(g);
  checkAdrNumbers(g);
  if (isDir(path.join(docs, 'superpowers'))) {
    fail(g, `${g.shown}/superpowers`, `this gate cannot see it; move specs to ${g.shown}/specs and plans to ${g.shown}/plans`);
  }
  resolveHashes(g.entries);
  writeBytes(process.stdout, g.entries.map(printable).join(''));
  return g.fails > 0 ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `check-docs: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
