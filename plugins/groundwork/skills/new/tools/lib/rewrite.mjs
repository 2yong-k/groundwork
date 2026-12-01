// The one twin function: a Bash permission rule binds only the Bash tool, so every
// Bash deny and ask rule needs a PowerShell twin. Stage 4 and the overlay union check with `state.mjs twins`, the
// migration calls twinOf directly, and importing this file runs nothing and prints nothing.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expandList, parseLists } from '../../templates/gates/lib/check-run.mjs';
import { readText } from './files.mjs';

const BASH = 'Bash(';
const PREFIX_ENDS = [':*', ' *'];
const LISTS = ['deny', 'ask'];

/** The PowerShell twin of a Bash rule: 'Bash(x:*)' and 'Bash(x *)' give 'PowerShell(x *)', 'Bash(x)' gives
 *  'PowerShell(x)', and a bare 'Bash' (a tool name alone matches every use of the tool) gives 'PowerShell';
 *  anything else (another tool, a non-string, an empty command) gives null.
 *  @param {unknown} rule  @returns {string | null} */
export function twinOf(rule) {
  if (rule === 'Bash') return 'PowerShell';
  if (typeof rule !== 'string' || !rule.startsWith(BASH) || !rule.endsWith(')')) return null;
  const command = rule.slice(BASH.length, -1);
  if (command === '') return null;
  const end = PREFIX_ENDS.find((e) => command.endsWith(e));
  if (end === undefined) return `PowerShell(${command})`;
  const prefix = command.slice(0, -end.length);
  return prefix === '' ? null : `PowerShell(${prefix} *)`;
}

/** The Bash rules of permissions.deny, then permissions.ask, in file order, whose twin is not in the same list.
 *  An absent list is empty; non-string entries are skipped. A list that is present and not an array throws.
 *  @param {{permissions?: {deny?: unknown[], ask?: unknown[]}}} settings
 *  @returns {{list: 'deny' | 'ask', rule: string, twin: string}[]} */
export function missingTwins(settings) {
  const permissions = settings?.permissions ?? {};
  return LISTS.flatMap((list) => {
    const rules = permissions[list];
    if (rules === undefined) return [];
    if (!Array.isArray(rules)) throw new TypeError(`permissions.${list} is not a list`);
    const present = new Set(rules);
    return rules.flatMap((rule) => {
      const twin = twinOf(rule);
      return twin === null || present.has(twin) ? [] : [{ list, rule, twin }];
    });
  });
}

// --- Gate chains, entry files and legacy tokens ---
// The move turns the shell chain of a legacy gate entry into scripts/check.json lists and the entry into a node
// alias, and rewrites the legacy script calls and typed gate commands left in other text. Nothing here reads or
// writes a file: the move hands in the text and writes what comes back.

/** @typedef {{name: string, run: string[], env?: Record<string, string>}} Step
 *  @typedef {{stems: Set<string>, gate: Record<string, string>, lists: Set<string>}} Ctx
 *  stems: the legacy stems to rewrite. Each git has two sets: its entry lists, hooks and workflow run: lines take the
 *  stems this git replaces; its docs, comments, settings rule strings and the reference scan take every legacy stem
 *  with no foreign copy in that git. gate: an old typed gate command -> its node form. lists: the list names being
 *  written. A clone of a moved main maps no gate and writes no list: its moved aliases still run. */

/** The stems of the legacy scripts, in byte order. A legacy token is a stem with its shell-script extension. */
export const STEMS = ['baseline', 'check-banned', 'check-docs', 'heavy', 'rg-none', 'sync-tokens', 'trunk'];

/** The typed gate slots once a project runs the node gates. */
export const FILLS = Object.freeze({ cmd_check: 'node scripts/check.mjs', cmd_verify: 'node scripts/check.mjs verify' });

const ALIAS = {
  check: FILLS.cmd_check,
  verify: FILLS.cmd_verify,
  e2e: 'node scripts/check.mjs e2e',
  install: 'node scripts/check.mjs install',
};
const LIST_ORDER = ['check', 'verify', 'e2e', 'install'];
const PACKAGE_LISTS = ['check', 'verify', 'e2e'];
const MAKE_LISTS = ['check', 'verify', 'install'];
const HOOKS_LINE = 'git config core.hooksPath .githooks || true';
const HOOKS_WIRING = ['git', 'config', 'core.hooksPath', '.githooks'];
const PREPARE = 'git config core.hooksPath .githooks || exit 0';
const LEDGER = 'docs/ledger.md';
const POSIX_KEY = 'baseline --key uses a POSIX class; write it as a JS regex (A1#11)';
// A POSIX class anywhere in a --key value, as baseline.mjs refuses it.
const POSIX_CLASS = /\[:[A-Za-z]+:\]/;
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const SCRIPT_PATH = /^(?:\.\/)?scripts\/([a-z-]+)\.sh$/;
const NAME_WORD = /^[a-z][a-z0-9-]*$/;
const TARGET = /^([A-Za-z0-9_./-]+)[ \t]*:(?![:=])(.*)$/;
const MAKE_NAME = /^[A-Za-z0-9_./-]+$/;
const TOKEN_START = '(?<![A-Za-z0-9_.-])';
const TOKEN_END = '(?![A-Za-z0-9_-])';
const PREFIX = "((?:[^ \\t`'\"/]+/)*)";
// The options of a shell call that leave its script to run as it is: errexit, nounset, xtrace, verbose.
const SHELL_OPTIONS = '(?: +-[euxv]+)*';
const DROP = Object.freeze({ ok: true, drop: true });
// pnpm's own commands: `pnpm <name>` runs one of these, never a package script of that name.
const PNPM_OWN = new Set(['add', 'approve-builds', 'audit', 'bin', 'c', 'cat-file', 'cat-index', 'config', 'create',
  'dedupe', 'deploy', 'dlx', 'doctor', 'env', 'exec', 'fetch', 'find-hash', 'help', 'i', 'import', 'init', 'install',
  'install-test', 'it', 'licenses', 'link', 'list', 'ln', 'ls', 'outdated', 'pack', 'patch', 'patch-commit',
  'patch-remove', 'prune', 'publish', 'rb', 'rebuild', 'recursive', 'remove', 'restart', 'rm', 'root', 'self-update',
  'server', 'setup', 'store', 't', 'tst', 'un', 'uninstall', 'unlink', 'up', 'update', 'upgrade', 'why']);

const refuse = (reason) => ({ ok: false, reason });
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const sameWords = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]);
const addAll = (into, items) => {
  for (const item of items) if (!into.includes(item)) into.push(item);
};

/** A regex for a legacy token of one of stems (the stem in group 1), or null when stems is empty: the move's rewrite
 *  and legacy.mjs's reference scan both match tokens with it.
 *  @param {Iterable<string>} stems  @param {string} [flags]  @returns {RegExp | null} */
export function legacyToken(stems, flags = '') {
  const alt = [...stems].map(escapeRe).join('|');
  return alt === '' ? null : new RegExp(`${TOKEN_START}(${alt})\\.sh${TOKEN_END}`, flags);
}

// --- parseChain ---

function escaped(s, at) {
  if (at >= s.length) return refuse('ends in a backslash');
  return s[at] === '\n' ? refuse('uses a newline') : { kind: 'text', text: s[at], at: at + 1 };
}

function singleQuoted(s, at) {
  const close = s.indexOf("'", at);
  if (close === -1) return refuse("has an unclosed '");
  const text = s.slice(at, close);
  return text.includes('\n') ? refuse('uses a newline') : { kind: 'text', text, at: close + 1 };
}

// In double quotes only \" \\ \` \$ are escapes; a backslash before any other character stays.
function doubleQuoted(s, at) {
  let text = '';
  for (let i = at; i < s.length; i += 1) {
    const c = s[i];
    if (c === '"') return { kind: 'text', text, at: i + 1 };
    if (c === '$') return refuse(s[i + 1] === '(' ? 'uses $(' : 'uses $ outside single quotes');
    if (c === '`' || c === '\n') return refuse(c === '`' ? 'uses `' : 'uses a newline');
    if (c === '\\' && i + 1 < s.length && '"\\`$'.includes(s[i + 1])) i += 1;
    text += s[i];
  }
  return refuse('has an unclosed "');
}

// The shell syntax an unquoted character at i starts, or null for a plain word character.
function operatorAt(s, i, wordStart) {
  const c = s[i];
  const two = s.slice(i, i + 2);
  if (two === '||' || two === '$(') return two;
  if (c === '\n') return 'a newline';
  if (c === '$') return '$ outside single quotes';
  if ('|;&<>`(){}'.includes(c)) return c;
  if ('*?['.includes(c)) return `an unquoted ${c}`;
  if (wordStart && (c === '~' || c === '#')) return `${c} at a word start`;
  return null;
}

// One piece of a chain at i: a blank, the && joiner, word text, or a refusal naming what it met.
function pieceAt(s, i, wordStart) {
  const c = s[i];
  if (c === ' ' || c === '\t') return { kind: 'blank', at: i + 1 };
  if (c === '&' && s[i + 1] === '&') return { kind: 'and', at: i + 2 };
  if (c === "'") return singleQuoted(s, i + 1);
  if (c === '"') return doubleQuoted(s, i + 1);
  if (c === '\\') return escaped(s, i + 1);
  const op = operatorAt(s, i, wordStart);
  return op === null ? { kind: 'text', text: c, at: i + 1 } : refuse(`uses ${op}`);
}

/** The commands of a shell chain joined by top-level &&, each as its words: unquoted text, '...' literal, "..." with
 *  only \" \\ \` \$ escaped, a backslash outside quotes escaping one character. Any other shell syntax refuses the
 *  chain; the reason names the first construct met.
 *  @param {string} script  @returns {{ok: true, commands: string[][]} | {ok: false, reason: string}} */
export function parseChain(script) {
  const commands = [];
  let words = [];
  let word = null;
  for (let i = 0; i < script.length;) {
    const piece = pieceAt(script, i, word === null);
    if (piece.ok === false) return piece;
    if (piece.kind === 'text') {
      word = (word ?? '') + piece.text;
    } else if (word !== null) {
      words.push(word);
      word = null;
    }
    if (piece.kind === 'and') {
      if (words.length === 0) return refuse('has an empty command before &&');
      commands.push(words);
      words = [];
    }
    i = piece.at;
  }
  if (word !== null) words.push(word);
  if (words.length === 0) return refuse(commands.length === 0 ? 'has no command' : 'has an empty command after &&');
  commands.push(words);
  return { ok: true, commands };
}

// --- chainToList ---

// A step name: the script stem for node <file>, the script for pnpm or npm run, the tool for uv run, else the
// program's base name; then -<word> when the next word is a plain lower-case word. It always passes the runner's
// step name rule.
function stepName(run) {
  const stem = (p) => {
    const base = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(0, dot) : base;
  };
  const [program, ...rest] = run;
  let base = stem(program);
  let next = rest[0];
  if (program === 'node' && /\.(?:mjs|js|cjs)$/.test(rest[0] ?? '')) {
    base = stem(rest[0]) === 'check-docs' ? 'docs' : stem(rest[0]);
    next = rest[1];
  } else if (['pnpm', 'npm', 'uv'].includes(program) && rest[0] === 'run' && rest.length > 1 && !rest[1].startsWith('-')) {
    base = rest[1];
    next = rest[2];
  }
  const word = NAME_WORD.test(next ?? '') ? `${base}-${next}` : base;
  const name = word.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '');
  return name === '' ? 'step' : name;
}

// Each repeated step name, across the lists in the order given, gets -2, -3, ...
function numbered(lists) {
  const used = new Set();
  return lists.map((entries) => entries.map((entry) => {
    if (typeof entry === 'string') return entry;
    let name = entry.name;
    for (let k = 2; used.has(name); k += 1) name = `${entry.name}-${k}`;
    used.add(name);
    return name === entry.name ? entry : { ...entry, name };
  }));
}

function legacyCall(argv, ctx) {
  const at = argv[0] === 'bash' || argv[0] === 'sh' ? 1 : 0;
  const m = SCRIPT_PATH.exec(argv[at] ?? '');
  return m !== null && ctx.stems.has(m[1]) ? { stem: m[1], args: argv.slice(at + 1) } : null;
}

// The node form of a wrapper whose words from `from` on are a command of their own: that command takes the same rules,
// and a dropped one drops the wrapper.
function wrapped(stem, args, from, ctx) {
  const plain = { ok: true, run: ['node', `scripts/${stem}.mjs`, ...args], leave: [] };
  if (from >= args.length) return plain;
  const inner = mapCommand(args.slice(from), ctx, true);
  if (!inner.ok || inner.drop) return inner;
  return { ok: true, run: ['node', `scripts/${stem}.mjs`, ...args.slice(0, from), ...inner.run], leave: inner.leave };
}

function legacyRun({ stem, args }, ctx) {
  if (stem === 'rg-none' && args.at(-1) === LEDGER && args.some((a) => a.includes('.{300}'))) return DROP;
  if (stem === 'heavy') return wrapped(stem, args, 1, ctx);
  if (stem === 'baseline') {
    const sep = args.indexOf('--');
    const options = sep === -1 ? args : args.slice(0, sep);
    if (options.some((w, i) => w === '--key' && POSIX_CLASS.test(options[i + 1] ?? ''))) return refuse(POSIX_KEY);
    if (sep !== -1) return wrapped(stem, args, sep + 1, ctx);
  }
  return { ok: true, run: ['node', `scripts/${stem}.mjs`, ...args], leave: [] };
}

// The path of a shell script the command runs that the move does not replace, or null.
function userScript(argv) {
  const file = argv[0] === 'bash' || argv[0] === 'sh' ? argv[1] : argv[0];
  return file !== undefined && file.endsWith('.sh') ? file.replace(/^\.\//, '') : null;
}

// The tool a pnpm exec or npx command runs, with its words, or null.
function toolOf(argv) {
  const from = (i) => (argv[i] !== undefined && !argv[i].startsWith('-') ? argv.slice(i) : null);
  if (argv[0] === 'pnpm' && argv[1] === 'exec') return from(2);
  if (argv[0] === 'npx') return argv[1] === '--no-install' ? from(2) : from(1);
  return null;
}

// The package script or make target a command runs: {tool, name, rest}, or null.
function scriptOf(argv) {
  const [program, first] = argv;
  const named = (tool, i) => (argv[i] === undefined || argv[i].startsWith('-')
    ? null
    : { tool, name: argv[i], rest: argv.slice(i + 1) });
  if ((program === 'pnpm' || program === 'npm') && first === 'run') return named(program, 2);
  if (program === 'pnpm' && first !== undefined && !PNPM_OWN.has(first)) return named(program, 1);
  return program === 'make' ? named(program, 1) : null;
}

// One command's words (no leading NAME=value) -> {run, leave}, {include}, DROP or a refusal. Inside a wrapper
// (nested) a list cannot be included, so its script runs as a step.
function mapCommand(argv, ctx, nested) {
  if (sameWords(argv, HOOKS_WIRING)) return DROP;
  const legacy = legacyCall(argv, ctx);
  if (legacy !== null) return legacyRun(legacy, ctx);
  const user = userScript(argv);
  if (user !== null) return { ok: true, run: argv, leave: [user] };
  const tool = toolOf(argv);
  if (tool !== null) return { ok: true, run: tool, leave: [] };
  const script = scriptOf(argv);
  if (script === null) return { ok: true, run: argv, leave: [] };
  if (!nested && ctx.lists.has(script.name)) {
    return script.rest.length === 0 ? { ok: true, include: script.name } : refuse(`gives the ${script.name} list more words`);
  }
  return { ok: true, run: script.tool === 'make' ? argv : [script.tool, 'run', script.name, ...script.rest], leave: [] };
}

// One command of a chain -> {entry: Step | list name | null (dropped), leave} or a refusal.
function commandEntry(words, ctx) {
  const env = {};
  let k = 0;
  for (; k < words.length; k += 1) {
    const m = ASSIGN.exec(words[k]);
    if (m === null) break;
    if (m[2].includes('$')) return refuse(`sets ${m[1]} to a value holding $`);
    env[m[1]] = m[2];
  }
  if (k === words.length) return refuse('sets a variable and runs no command');
  const mapped = mapCommand(words.slice(k), ctx, false);
  if (!mapped.ok) return mapped;
  if (mapped.drop) return { ok: true, entry: null, leave: [] };
  if (mapped.include !== undefined) {
    return k > 0 ? refuse(`sets a variable for the ${mapped.include} list`) : { ok: true, entry: mapped.include, leave: [] };
  }
  const token = legacyToken(ctx.stems);
  const left = token === null ? undefined : mapped.run.find((w) => token.test(w));
  if (left !== undefined) return refuse(`still names a legacy script in ${left}`);
  const step = { name: stepName(mapped.run), run: mapped.run, ...(k > 0 ? { env } : {}) };
  return { ok: true, entry: step, leave: mapped.leave };
}

// The entries of a chain with repeated step names not yet numbered: the entry files number them across the file.
function chainEntries(script, ctx) {
  if (script === HOOKS_LINE) return { ok: true, entries: [], leave: [] };
  const parsed = parseChain(script);
  if (!parsed.ok) return parsed;
  const entries = [];
  const leave = [];
  for (const words of parsed.commands) {
    const r = commandEntry(words, ctx);
    if (!r.ok) return r;
    if (r.entry !== null) entries.push(r.entry);
    addAll(leave, r.leave);
  }
  return { ok: true, entries, leave };
}

/** The scripts/check.json entries of a legacy gate chain: each command becomes a step, the name of a list being
 *  written an include; the hook wiring and the ledger row length check are dropped (the node gates do both). leave
 *  lists the user scripts the chain still runs as they are. A chain outside the grammar, or a command no rule
 *  carries, gives the reason instead.
 *  @param {string} script  @param {Ctx} ctx
 *  @returns {{ok: true, entries: (string|Step)[], leave: string[]} | {ok: false, reason: string}} */
export function chainToList(script, ctx) {
  const r = chainEntries(script, ctx);
  return r.ok ? { ...r, entries: numbered([r.entries])[0] } : r;
}

// --- rewriteTokens ---

function rewriteGates(line, gate) {
  const keys = Object.keys(gate).filter((k) => k !== '').sort((a, b) => b.length - a.length);
  if (keys.length === 0) return line;
  const re = new RegExp(`(?<=^|[ \`(])(?:BASELINE_BASE=([^ \\t\`]+) )?(${keys.map(escapeRe).join('|')})(?=$|[ \`).,])`, 'gm');
  return line.replace(re, (m, base, key) => (base === undefined ? gate[key] : `${gate[key]} --base ${base}`));
}

/** One line with each typed gate command of ctx.gate in its node form (a BASELINE_BASE=<v> before it becomes
 *  --base <v> after it) and the legacy script calls of ctx.stems in node form: a shell call of <p>scripts/<stem>
 *  (its -e, -u, -x and -v options dropped with the shell) and a direct call that opens a code span or a line and
 *  has more text after it become node <p>scripts/<stem>.mjs, and any other legacy token takes the .mjs extension.
 *  Other stems stay.
 *  @param {string} line  @param {Ctx} ctx  @returns {string} */
export function rewriteTokens(line, ctx) {
  const gated = rewriteGates(line, ctx.gate);
  const alt = [...ctx.stems].map(escapeRe).join('|');
  if (alt === '') return gated;
  const shellCall = new RegExp(
    `(?<![A-Za-z0-9_./-])(?:bash|sh)${SHELL_OPTIONS}( +)${PREFIX}scripts/(${alt})\\.sh${TOKEN_END}`, 'g');
  const directCall = new RegExp(`(^[ \\t]*(?:- )?(?:run: )?|\`)${PREFIX}scripts/(${alt})\\.sh(?= +[^ \\t\`])`, 'gm');
  return gated
    .replace(shellCall, (m, gap, p, stem) => `node${gap}${p}scripts/${stem}.mjs`)
    .replace(directCall, (m, lead, p, stem) => `${lead}node ${p}scripts/${stem}.mjs`)
    .replace(legacyToken(ctx.stems, 'g'), (m, stem) => `${stem}.mjs`);
}

// --- the line map ---
// The lines of groundwork's templates and module rules that 1.1.0 reshaped beyond a token rewrite, each with the lines
// that replace it.

/** @typedef {{source: string, old: string, new: string[], why: string}} LineRow
 *  source: the template or module the line came from; old: that line, a {{name}} in it matching any non-empty text;
 *  new: the lines that replace it (none removes it); why: the reason in plain words. */

const LINE_MAP = fileURLToPath(new URL('../line-map-0.1.json', import.meta.url));
const SLOT = /\{\{([A-Za-z0-9_]+)\}\}/g;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const OPERATOR = /&&|[|;>]|\$\(/;
// A <word> placeholder of a command: its angle brackets are no redirection.
const PLACEHOLDER = /<[^<> \t`]+>/g;
const named = (ext) => new RegExp(`${TOKEN_START}(${STEMS.map(escapeRe).join('|')})\\.${ext}${TOKEN_END}`, 'g');
const LEGACY_NAME = named('sh');
const NODE_NAME = named('mjs');
const patterns = new WeakMap();

/** The rows of the line map shipped beside the tools.
 *  @returns {LineRow[]} */
export function loadLineMap() {
  return JSON.parse(readFileSync(LINE_MAP, 'utf8'));
}

// A row's old line as an anchored regex: its text literal, each {{name}} any non-empty text, a name met again the
// same text; with the slot names in group order.
function patternOf(row) {
  let pattern = patterns.get(row);
  if (pattern !== undefined) return pattern;
  const names = [];
  let source = '';
  let at = 0;
  for (const m of row.old.matchAll(SLOT)) {
    source += escapeRe(row.old.slice(at, m.index));
    const k = names.indexOf(m[1]);
    if (k === -1) names.push(m[1]);
    source += k === -1 ? '(.+?)' : `(?:\\${k + 1})`;
    at = m.index + m[0].length;
  }
  pattern = { re: new RegExp(`^${source}${escapeRe(row.old.slice(at))}$`), names };
  patterns.set(row, pattern);
  return pattern;
}

/** The first row whose old line matches line, with the text each of its {{name}} slots matched; null when none does.
 *  @param {string} line  @param {LineRow[]} rows  @returns {{row: LineRow, slots: Record<string, string>} | null} */
export function matchRow(line, rows) {
  for (const row of rows) {
    const { re, names } = patternOf(row);
    const m = re.exec(line);
    if (m !== null) return { row, slots: Object.fromEntries(names.map((name, i) => [name, m[i + 1]])) };
  }
  return null;
}

// The legacy stems a row names: by a legacy token in its old line, or by a node script in its new lines.
function namedStems(row) {
  const stems = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
  return [...stems(row.old, LEGACY_NAME), ...row.new.flatMap((line) => stems(line, NODE_NAME))];
}

/** The rows that may apply when stems are the legacy stems being rewritten: those naming no other legacy stem, so a
 *  moved line never points at a node script its git does not get. A line no row applies to keeps to the token rule.
 *  @param {LineRow[]} rows  @param {Set<string>} stems  @returns {LineRow[]} */
export function rowsFor(rows, stems) {
  return rows.filter((row) => namedStems(row).every((stem) => stems.has(stem)));
}

// A row's new lines: {{cmd_check}} and {{cmd_verify}} as the node gate commands, any other slot as the text its old
// line matched.
function filled(row, slots) {
  const fill = (m, name) => (Object.hasOwn(FILLS, name) ? FILLS[name] : Object.hasOwn(slots, name) ? slots[name] : m);
  return row.new.map((line) => line.replace(SLOT, fill));
}

// The fence open after line: a fence line opens one when none is open and closes the open one when it is made of the
// same character, at least as long, with nothing after it.
function fenceAfter(line, open) {
  const m = FENCE.exec(line);
  if (m === null) return open;
  if (open === null) return m[1];
  const closes = m[1][0] === open[0] && m[1].length >= open.length && line.slice(m[0].length).trim() === '';
  return closes ? null : open;
}

// Whether a rewritten line calls a moved script beside a shell operator in one code span, or anywhere in a fenced
// line: a typed command runs one program, so such a line is carried by hand instead of written as a node chain.
function compound(line, fenced, stems) {
  const alt = [...stems].map(escapeRe).join('|');
  if (alt === '') return false;
  const call = new RegExp(`(?<![A-Za-z0-9_./-])node +${PREFIX}scripts/(?:${alt})\\.mjs${TOKEN_END}`);
  const parts = fenced ? [line] : line.split('`').filter((part, k, all) => k % 2 === 1 && k < all.length - 1);
  return parts.some((part) => call.test(part) && OPERATOR.test(part.replace(PLACEHOLDER, '')));
}

/** text with each line a row of rowsFor(rows, ctx.stems) matches replaced by the row's filled new lines (none for an
 *  empty list) and every other line through rewriteTokens. A rewritten line that calls a moved script beside &&, ||,
 *  |, ;, $( or > (the > of a <word> placeholder aside) in the same code span or fenced line stays as it is and is
 *  listed in residual with its line number and its index among the lines returned. CRLF is folded first, so text comes
 *  back with LF line breaks; changed counts the lines replaced or rewritten.
 *  @param {string} text  @param {LineRow[]} rows  @param {Ctx} ctx
 *  @returns {{text: string, changed: number, residual: {n: number, at: number, line: string}[]}} */
export function applyLineMap(text, rows, ctx) {
  const out = [];
  const residual = [];
  let changed = 0;
  let fence = null;
  const usable = rowsFor(rows, ctx.stems);
  text.replaceAll('\r\n', '\n').split('\n').forEach((line, i) => {
    const fenced = fence !== null;
    fence = fenceAfter(line, fence);
    const hit = matchRow(line, usable);
    if (hit !== null) {
      out.push(...filled(hit.row, hit.slots));
      changed += 1;
      return;
    }
    const next = rewriteTokens(line, ctx);
    if (next === line) {
      out.push(line);
    } else if (compound(next, fenced, ctx.stems)) {
      residual.push({ n: i + 1, at: out.length, line });
      out.push(line);
    } else {
      out.push(next);
      changed += 1;
    }
  });
  return { text: out.join('\n'), changed, residual };
}

// --- entry files ---

// A converted chain with no step left cannot be a list.
const listOf = (r) => (r.ok && r.entries.length === 0 ? refuse('leaves no step') : r);
const manualOf = (file, name, reason) => `${file} "${name}": ${reason}; write its scripts/check.json list by hand`;
// An entry file includes only the lists it makes itself, so every include it writes has its list.
const ownLists = (ctx, names) => ({ ...ctx, lists: new Set(names.filter((name) => ctx.lists.has(name))) });
// The package scripts that become lists: check, and whichever of verify and e2e it has; none without check.
const entryLists = (scripts) => (typeof scripts.check === 'string'
  ? PACKAGE_LISTS.filter((n) => typeof scripts[n] === 'string') : []);

// Why list name, its includes expanded, would run one list twice or run itself (the gate runner refuses both), or
// null. made holds the lists converted so far; an include of a list not in it is walked as an empty list.
function overlap(made, name) {
  const seen = new Set();
  const walk = (list, trail) => {
    if (trail.includes(list)) {
      return list === name ? 'would run itself in a loop' : `would run the ${list} list, which runs itself in a loop`;
    }
    if (seen.has(list)) return `would run the ${list} list twice`;
    seen.add(list);
    for (const entry of made[list] ?? []) {
      const why = typeof entry === 'string' ? walk(entry, [...trail, list]) : null;
      if (why !== null) return why;
    }
    return null;
  };
  return walk(name, []);
}

// The [name, result] pairs of an entry file's converted lists, with each list whose expansion would run a list twice
// or run itself refused. A list that includes a refused one is refused too, as its own expansion meets the same list.
function settle(converted) {
  const made = {};
  for (const [name, r] of Object.entries(converted)) if (r.ok) made[name] = r.entries;
  return Object.entries(converted).map(([name, r]) => {
    const why = r.ok ? overlap(made, name) : null;
    return [name, why === null ? r : refuse(why)];
  });
}

// The lists made, in list order and numbered across the file, checked with the gate runner's own validator. A list
// map it refuses is a bug here, so it throws as one. A file with a manual item holds an unfinished map.
function finish(made, manual) {
  const order = LIST_ORDER.filter((name) => Object.hasOwn(made, name));
  const lists = Object.fromEntries(numbered(order.map((name) => made[name])).map((entries, i) => [order[i], entries]));
  if (manual.length > 0 || !Object.hasOwn(lists, 'check')) return lists;
  const text = JSON.stringify(lists);
  try {
    for (const name of order) expandList(parseLists(text, 'scripts/check.json'), name);
  } catch (err) {
    throw new Error(`rewrite made lists the gate runner refuses: ${err.message}`, { cause: err });
  }
  return lists;
}

// Whether text still has bash or sh run the node file of one of stems in one command.
function shellRunsNode(text, stems) {
  const alt = [...stems].map(escapeRe).join('|');
  const word = '[^ \\t&|;()]';
  const call = `(?<![A-Za-z0-9_./-])(?:bash|sh)(?:[ \\t]+${word}+)*?[ \\t]+${word}*`;
  return new RegExp(`${call}${TOKEN_START}(?:${alt})\\.mjs${TOKEN_END}`).test(text);
}

// A package script outside the lists after the move: the hook-wiring prepare with exit 0, a script holding a legacy
// token with the token rewrite, or as it is with a manual item when that rewrite would leave bash or sh running a
// node file.
function otherScript(name, value, ctx) {
  if (name === 'prepare' && value === HOOKS_LINE) return { value: PREPARE };
  const token = legacyToken(ctx.stems);
  if (token === null || !token.test(value)) return { value };
  const next = rewriteTokens(value, ctx);
  if (!shellRunsNode(next, ctx.stems)) return { value: next };
  return { value, manual: `package.json "${name}": runs a legacy script through bash or sh in a form the move does not `
    + 'rewrite; change it to call the node script by hand' };
}

/** The lists of a package.json and its scripts after the move: check, and whichever of verify and e2e it has, become
 *  lists and their scripts node aliases; the hook-wiring prepare keeps its line with exit 0; any other script
 *  holding a legacy token gets the token rewrite only, unless bash or sh would still run a node file after it. A list
 *  chain no rule carries, or one whose list would run a list twice or run itself, and such a script stay as they are
 *  and give a manual item.
 *  @param {{scripts?: Record<string, unknown>}} pkg  @param {Ctx} ctx
 *  @returns {{lists: Record<string, (string|Step)[]>, scripts: Record<string, unknown>, manual: string[], leave: string[]}} */
export function packageToLists(pkg, ctx) {
  const source = isRecord(pkg?.scripts) ? pkg.scripts : {};
  const scripts = { ...source };
  const names = entryLists(source);
  const own = ownLists(ctx, names);
  const converted = Object.fromEntries(names.map((name) => [name, listOf(chainEntries(source[name], own))]));
  const made = {};
  const manual = [];
  const leave = [];
  for (const [name, r] of settle(converted)) {
    if (!r.ok) {
      manual.push(manualOf('package.json', name, r.reason));
      continue;
    }
    made[name] = r.entries;
    addAll(leave, r.leave);
    scripts[name] = ALIAS[name];
  }
  // A manual item about a script outside the lists leaves the lists whole, so they are still checked.
  const others = [];
  for (const [name, value] of Object.entries(source)) {
    if (names.includes(name) || typeof value !== 'string') continue;
    const r = otherScript(name, value, ctx);
    scripts[name] = r.value;
    if (r.manual !== undefined) others.push(r.manual);
  }
  return { lists: finish(made, manual), scripts, manual: [...manual, ...others], leave };
}

// The rules of a Makefile: each target line with its prerequisite text and the indexes of its recipe lines (tab lines;
// blank and comment lines between them do not end a recipe).
function rulesOf(lines) {
  const rules = [];
  lines.forEach((line, at) => {
    const m = line.startsWith('\t') ? null : TARGET.exec(line);
    if (m === null) return;
    const recipe = [];
    for (let j = at + 1; j < lines.length; j += 1) {
      if (lines[j].startsWith('\t')) recipe.push(j);
      else if (!/^[ \t]*$/.test(lines[j]) && !lines[j].startsWith('#')) break;
    }
    rules.push({ target: m[1], prereqs: m[2].split(/[ \t]+/).filter((w) => w !== ''), at, recipe });
  });
  return rules;
}

// A recipe line as the shell gets it: no tab, no @ - + prefix, $$ as $; '' for a blank or comment line.
function recipeCommand(line) {
  const body = line.slice(1).replace(/^[ \t@+-]*/, '').replace(/[ \t]+$/, '');
  if (body.startsWith('#')) return { ok: true, text: '' };
  const undoubled = body.replace(/\$\$/g, '');
  const at = undoubled.indexOf('$');
  if (at !== -1) return refuse(`uses ${undoubled[at + 1] === '(' ? '$(' : '$'} (a make variable)`);
  return { ok: true, text: body.replace(/\$\$/g, () => '$') };
}

function commandsOf(rule, lines) {
  const texts = [];
  for (const j of rule.recipe) {
    const r = recipeCommand(lines[j]);
    if (!r.ok) return r;
    if (r.text !== '') texts.push(r.text);
  }
  return { ok: true, texts };
}

// A recipe line that is a comment: make hands it to the shell, which runs nothing.
const RECIPE_COMMENT = /^\t[ \t@+-]*#/;

// The edits that make a converted rule head (its target line and its one new recipe line): each recipe command goes,
// and the comment and blank lines among them stay as they were, after the new line.
function convertRule(edits, lines, rule, head) {
  edits.set(rule.at, head);
  for (const j of rule.recipe) if (!RECIPE_COMMENT.test(lines[j])) edits.set(j, []);
}

// The edits that give each recipe line of a rule the token rewrite, its tab and prefix kept.
function rewriteRecipe(edits, lines, rule, ctx) {
  for (const j of rule.recipe) {
    const [lead] = /^\t[ \t@+-]*/.exec(lines[j]);
    edits.set(j, [lead + rewriteTokens(lines[j].slice(lead.length), ctx)]);
  }
}

function ruleToList(rule, lines, ctx) {
  const odd = rule.prereqs.find((w) => !MAKE_NAME.test(w));
  if (odd !== undefined) return refuse(`its target line holds ${odd}, not only prerequisites`);
  const other = rule.prereqs.find((w) => !ctx.lists.has(w));
  if (other !== undefined) return refuse(`prerequisite ${other} is not a list being written`);
  const commands = commandsOf(rule, lines);
  if (!commands.ok) return commands;
  const entries = [...rule.prereqs];
  const leave = [];
  for (const text of commands.texts) {
    const r = chainEntries(text, ctx);
    if (!r.ok) return r;
    entries.push(...r.entries);
    addAll(leave, r.leave);
  }
  return { ok: true, entries, leave };
}

// An install target whose recipe is only the hook wiring stays as it is.
function onlyWiring(rule, lines) {
  const commands = commandsOf(rule, lines);
  return rule.target === 'install' && rule.prereqs.length === 0 && commands.ok && sameWords(commands.texts, [HOOKS_LINE]);
}

/** The lists of a Makefile and its text after the move: the recipes of check, and whichever of verify and install it
 *  has, become lists (prerequisites as leading includes) and each target one node line; an install recipe of only the
 *  hook wiring stays as it is; the recipe lines of every other target get the token rewrite only. A list target no
 *  rule carries, or one whose list would run a list twice or run itself, stays as it is and gives a manual item. text
 *  has LF line breaks.
 *  @param {string} text  @param {Ctx} ctx
 *  @returns {{lists: Record<string, (string|Step)[]>, text: string, manual: string[], leave: string[]}} */
export function makefileToLists(text, ctx) {
  const lines = text.split('\n');
  const rules = rulesOf(lines);
  const listTargets = rules.some((r) => r.target === 'check') ? MAKE_LISTS : [];
  const own = ownLists(ctx, listTargets.filter((t) => rules.some((r) => r.target === t && !onlyWiring(r, lines))));
  const edits = new Map();
  const converted = {};
  for (const rule of rules) {
    if (!listTargets.includes(rule.target)) rewriteRecipe(edits, lines, rule, ctx);
    // A list target with a second rule stays as it is, every rule of it.
    else if (!Object.hasOwn(converted, rule.target) && !onlyWiring(rule, lines)) {
      const twice = rules.filter((r) => r.target === rule.target).length > 1;
      converted[rule.target] = twice ? refuse('has more than one rule') : listOf(ruleToList(rule, lines, own));
    }
  }
  const made = {};
  const manual = [];
  const leave = [];
  for (const [target, r] of settle(converted)) {
    if (!r.ok) {
      manual.push(manualOf('Makefile', target, r.reason));
      continue;
    }
    made[target] = r.entries;
    addAll(leave, r.leave);
    // A list target makes a list only when it has one rule.
    convertRule(edits, lines, rules.find((x) => x.target === target), [`${target}:`, `\t${ALIAS[target]}`]);
  }
  const out = lines.flatMap((line, j) => edits.get(j) ?? [line]).join('\n');
  return { lists: finish(made, manual), text: out, manual, leave };
}

// --- shell-only shapes ---
// The db apply command and the inline variables the legacy prose had Claude write as shell text. The apply shapes it
// prescribed become scripts/db-push.mjs, filled from the db-push pattern of reference/baseline-scaffold.md; any other
// shape is a manual item Claude carries in the same move.

const PATTERN = fileURLToPath(new URL('../../reference/baseline-scaffold.md', import.meta.url));
const PATTERN_MARK = '<!-- pattern: db-push -->';
const PATTERN_SLOTS = ['{{db_push_env}}', '{{db_push_argv}}', '{{db_types_argv}}', '{{db_types_file}}'];
const DB_PUSH = Object.freeze({ path: 'scripts/db-push.mjs', run: 'node scripts/db-push.mjs', shell: 'scripts/db-push.sh' });
const DB_NAMES = ['db:push', 'verify:db', 'db-push', 'verify-db'];
const STAGING_REF = 'SUPABASE_STAGING_REF';
const PROD_REF = 'SUPABASE_PROD_REF';
const LEADING_ASSIGN = /^[ \t]*([A-Za-z_][A-Za-z0-9_]*)=/;
// The main-checkout guard the prose put first, with the && after it.
const GUARD = /^\[ +"\$\(git branch --show-current\)" += +("?)main\1 +\] +\|\| +\{ [^{}]*; *exit 1; *\} +&& +/;
const PATH_WORD = '([A-Za-z0-9_./@+-]+)';
// The end of the types step: its output written to <file>.tmp, then that renamed over <file>.
const TYPES_END = new RegExp(`^(.+?) *> *${PATH_WORD} +&& +mv +${PATH_WORD} +${PATH_WORD}$`);
const SET_LINE = 'set -euo pipefail';
const REF_LINE = /^ref="\$\{([A-Za-z_][A-Za-z0-9_]*):\?[^"}]*\}"$/;
const REF_USE = /"\$\{ref\}"|"\$ref"|\$\{ref\}|\$ref(?![A-Za-z0-9_])/;
// Stands for the ref variable in a shell file's commands, so they parse as a chain; no shell text holds it.
const REF_MARK = '\u0001ref\u0001';
const SHELL_RUNNERS = new Set(['bash', 'sh']);
const REMOTE = '--remote=';
// What a db:push manual item adds when the script runs the legacy shell file, which the move then leaves in place.
const SHELL_FILE_GOES = `, then remove ${DB_PUSH.shell} once its work is in ${DB_PUSH.path}`;

const manualShape = (file, name, shape, then = '') => `${file} "${name}": ${shape}; `
  + `convert it to the 1.1.0 form${then} (reference/baseline-scaffold.md, the db-push pattern)`;

/** The body of the fenced js block right after the db-push pattern line of reference/baseline-scaffold.md beside the
 *  tools, read with its BOM dropped and CRLF folded, ending in LF. A missing block is a bug here, so it throws.
 *  @returns {string} */
export function loadDbPushPattern() {
  const doc = readText(PATTERN).text.split('\n');
  const at = doc.indexOf(PATTERN_MARK);
  const open = at === -1 ? -1 : doc.findIndex((line, i) => i > at && line.trim() !== '');
  const close = open === -1 || doc[open] !== '```js' ? -1 : doc.indexOf('```', open + 1);
  if (close === -1) throw new Error(`reference/baseline-scaffold.md has no js block after ${PATTERN_MARK}`);
  return `${doc.slice(open + 1, close).join('\n')}\n`;
}

// A command that sets a variable first, or null: the text's first command, or any command of its && chain.
function assignShape(text) {
  const lead = LEADING_ASSIGN.exec(text);
  if (lead !== null) return `sets ${lead[1]} before its command`;
  const parsed = parseChain(text);
  const assign = parsed.ok ? parsed.commands.map(([word]) => ASSIGN.exec(word)).find((m) => m !== null) : undefined;
  return assign === undefined ? null : `sets ${assign[1]} before its command`;
}

// What makes a db script or recipe line shell-only, or null for a plain command every shell runs alike.
function shellShape(text) {
  if (text.trim() === '') return null;
  const assign = assignShape(text);
  if (assign !== null) return assign;
  const parsed = parseChain(text);
  if (!parsed.ok) return parsed.reason;
  if (parsed.commands.length > 1) return 'runs more than one command';
  if (/['\\]/.test(text)) return 'uses a single quote or a backslash';
  const [program] = parsed.commands[0];
  return SHELL_RUNNERS.has(program) || program.endsWith('.sh') ? 'runs a shell script' : null;
}

// The shell-only scripts of a package.json, in file order: a db script holding shell syntax, and any script outside
// the entry lists (whose variables become step env) that sets a variable first.
function packageShapes(scripts) {
  const lists = entryLists(scripts);
  return Object.entries(scripts).flatMap(([name, value]) => {
    if (typeof value !== 'string' || lists.includes(name)) return [];
    const shape = DB_NAMES.includes(name) ? shellShape(value) : assignShape(value);
    return shape === null ? [] : [{ name, shape }];
  });
}

// The db targets of a Makefile whose recipe holds shell syntax, each with the indexes of those recipe lines and
// whether it is the target's only rule.
function makefileShapes(lines) {
  const rules = rulesOf(lines);
  return rules.filter((rule) => DB_NAMES.includes(rule.target)).flatMap((rule) => {
    const found = rule.recipe.flatMap((j) => {
      const r = recipeCommand(lines[j]);
      const shape = r.ok ? shellShape(r.text) : r.reason;
      return shape === null ? [] : [{ j, shape }];
    });
    if (found.length === 0) return [];
    const single = rules.filter((r) => r.target === rule.target).length === 1;
    return [{ name: rule.target, shape: found[0].shape, rule, at: found.map((f) => f.j), single }];
  });
}

/** The shell-only shapes convertShellOnly reads, for the reference scan: the names of the package scripts and the
 *  indexes (from 0, of the LF lines) of the Makefile recipe lines that hold one.
 *  @param {{pkg?: object, makefile?: string}} input  @returns {{scripts: string[], lines: number[]}} */
export function shellOnlyShapes(input) {
  const scripts = isRecord(input?.pkg?.scripts) ? packageShapes(input.pkg.scripts).map((s) => s.name) : [];
  const lines = typeof input?.makefile === 'string' ? makefileShapes(input.makefile.split('\n')).flatMap((s) => s.at) : [];
  return { scripts, lines };
}

// The commands before a known types step's end and its types file (the guard first is optional), or null: the step's
// output written to <file>.tmp, then that renamed over <file>, a relative path.
function typesTail(body) {
  const end = TYPES_END.exec(body.replace(GUARD, ''));
  if (end === null) return null;
  const [, chain, tmp, moved, file] = end;
  return tmp === `${file}.tmp` && moved === tmp && !file.startsWith('/') ? { chain, file } : null;
}

// The ref both commands name in their one --remote= word each, or null; mark: what it must be when set.
function remoteRef(push, types, mark) {
  const remotes = [push, types].map((words) => words.filter((w) => w.startsWith(REMOTE)));
  if (remotes.some((r) => r.length !== 1) || remotes[0][0] !== remotes[1][0]) return null;
  const ref = remotes[0][0].slice(REMOTE.length);
  return ref === '' || (mark !== undefined && ref !== mark) ? null : ref;
}

// The two commands, the types file and the old ref of a known apply chain (the guard first is optional), or null.
// mark: what every --remote= value must be when the chain came from a shell file; an inline chain holds the ref.
function knownPush(body, mark) {
  const tail = typesTail(body);
  if (tail === null) return null;
  const parsed = parseChain(tail.chain);
  if (!parsed.ok || parsed.commands.length !== 2) return null;
  const [push, types] = parsed.commands.map((argv) => toolOf(argv) ?? argv);
  if (!sameWords(push.slice(0, 3), ['supabase', 'db', 'push']) || !sameWords(types.slice(0, 3), ['supabase', 'gen', 'types'])) {
    return null;
  }
  const ref = remoteRef(push, types, mark);
  return ref === null ? null : { push, types, file: tail.file, ref, yes: push.includes('--yes') };
}

// The known apply chain of the legacy shell file: set -euo pipefail first, the ref read from one variable with :?
// before any line uses it, then the commands, each line run in turn; null when the text holds anything else.
function shellFilePush(text) {
  const body = text.replaceAll('\r\n', '\n').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  if (body[0] !== SET_LINE || body.some((l) => l.endsWith('\\'))) return null;
  const at = body.findIndex((l) => REF_LINE.test(l));
  if (at === -1 || body.slice(1, at).some((l) => REF_USE.test(l))) return null;
  const commands = body.filter((l, i) => i !== 0 && i !== at);
  if (commands.some((l) => REF_LINE.test(l))) return null;
  const made = knownPush(commands.join(' && ').replace(new RegExp(REF_USE.source, 'g'), REF_MARK), REF_MARK);
  return made === null ? null : { ...made, env: REF_LINE.exec(body[at])[1] };
}

// A known apply chain written inline: the ref it names then comes from the variable --yes picks.
function inlinePush(body) {
  const made = knownPush(body);
  return made === null ? null : { ...made, env: made.yes ? STAGING_REF : PROD_REF, followUp: true };
}

// Whether a db:push script runs the legacy shell file, alone (the guard first is optional here too).
function runsShellFile(value) {
  const parsed = parseChain(value.replace(GUARD, ''));
  if (!parsed.ok || parsed.commands.length !== 1) return false;
  const [argv] = parsed.commands;
  const words = SHELL_RUNNERS.has(argv[0]) ? argv.slice(1) : argv;
  return words.length === 1 && words[0].replace(/^\.\//, '') === DB_PUSH.shell;
}

// The known apply of a db:push script: its chain written inline, or a run of the legacy shell file whose text is
// shell. null when neither matches.
function scriptPush(value, shell) {
  const inline = inlinePush(value);
  if (inline !== null) return inline;
  const made = typeof shell === 'string' && runsShellFile(value) ? shellFilePush(shell) : null;
  return made === null ? null : { ...made, removes: true };
}

// The known apply chain of a db-push recipe, its lines joined as make runs them (it stops at the first failing
// line), or null; a line whose errors make ignores is not that shape.
function recipePush(rule, lines) {
  if (rule.recipe.some((j) => /[-+]/.test(/^\t[ \t@+-]*/.exec(lines[j])[0]))) return null;
  const commands = commandsOf(rule, lines);
  return commands.ok ? inlinePush(commands.texts.join(' && ')) : null;
}

// A word as JavaScript source: a string literal, with the old ref as the constant ref in its --remote= value, or
// anywhere in it when the ref is the mark of a shell file's variable, which no other text holds.
function wordSource(word, ref) {
  const head = word.startsWith(REMOTE) ? REMOTE : '';
  if (head === '' && ref !== REF_MARK) return JSON.stringify(word);
  const [pre, ...rest] = word.slice(head.length).split(ref);
  if (rest.length === 0) return JSON.stringify(word);
  const parts = rest.flatMap((part) => (part === '' ? ['ref'] : ['ref', JSON.stringify(part)]));
  return [JSON.stringify(head + pre), ...parts].join(' + ');
}

const argvSource = (words, ref) => `[${words.map((w) => wordSource(w, ref)).join(', ')}]`;

// The pattern with each slot filled with JavaScript source. A pattern without a slot is a bug here, so it throws.
function filledPattern(pattern, made) {
  if (typeof pattern !== 'string') throw new TypeError('convertShellOnly: the db-push pattern is not text');
  const missing = PATTERN_SLOTS.find((slot) => !pattern.includes(slot));
  if (missing !== undefined) throw new Error(`convertShellOnly: the db-push pattern has no ${missing}`);
  const source = {
    '{{db_push_env}}': JSON.stringify(made.env),
    '{{db_push_argv}}': argvSource(made.push, made.ref),
    '{{db_types_argv}}': argvSource(made.types, made.ref),
    '{{db_types_file}}': JSON.stringify(made.file),
  };
  return PATTERN_SLOTS.reduce((text, slot) => text.replaceAll(slot, () => source[slot]), pattern);
}

// The package scripts after their shapes, or null when none changed: a db:push running the known apply becomes the
// node script once place takes its file; every other shape is a manual item in out.
function packageShapesOut(scripts, dbPushSh, out, place) {
  const next = { ...scripts };
  let changed = false;
  for (const { name, shape } of packageShapes(scripts)) {
    const made = name === 'db:push' ? scriptPush(scripts[name], dbPushSh) : null;
    if (made === null) {
      const then = name === 'db:push' && runsShellFile(scripts[name]) ? SHELL_FILE_GOES : '';
      addAll(out.manual, [manualShape('package.json', name, shape, then)]);
    } else if (place('package.json', name, made)) {
      next[name] = DB_PUSH.run;
      changed = true;
    }
  }
  return changed ? next : null;
}

// The Makefile after its shapes, or null when no line changed: the only rule of a db-push target running the known
// apply gets the node recipe line once place takes its file, its comment lines kept; every other shape is a manual
// item in out.
function makefileShapesOut(text, out, place) {
  const lines = text.split('\n');
  const edits = new Map();
  for (const { name, shape, rule, single } of makefileShapes(lines)) {
    const made = name === 'db-push' && single ? recipePush(rule, lines) : null;
    if (made === null) addAll(out.manual, [manualShape('Makefile', name, shape)]);
    else if (place('Makefile', name, made)) convertRule(edits, lines, rule, [lines[rule.at], `\t${DB_PUSH.run}`]);
  }
  return edits.size > 0 ? lines.flatMap((line, j) => edits.get(j) ?? [line]).join('\n') : null;
}

/** The shell-only shapes of a project after the move. A db:push script running the known apply chain inline or
 *  through the legacy shell file, and a Makefile db-push target running it, become scripts/db-push.mjs filled from
 *  pattern (loadDbPushPattern's block) and a node script or recipe line; a ref written in the chain now comes from
 *  SUPABASE_STAGING_REF (with --yes) or SUPABASE_PROD_REF, and a follow-up names the old one. Any other db script or
 *  target holding shell syntax, and any package script outside the entry lists that sets a variable first, stays as
 *  it is and gives a manual item. scripts and makefile are there only when something changed; makefile has LF breaks.
 *  @param {{pkg?: {scripts?: Record<string, unknown>}, makefile?: string, dbPushSh?: string}} input
 *  @param {string} pattern
 *  @returns {{writes: {path: string, text: string}[], removes: string[], scripts?: Record<string, unknown>,
 *    makefile?: string, manual: string[], followUps: string[]}} */
export function convertShellOnly(input, pattern) {
  const out = { writes: [], removes: [], manual: [], followUps: [] };
  // One file holds the project's apply: a second source that would write other text is carried by hand.
  const place = (file, name, made) => {
    const text = filledPattern(pattern, made);
    const before = out.writes.find((w) => w.path === DB_PUSH.path);
    if (before !== undefined && before.text !== text) {
      addAll(out.manual, [manualShape(file, name, `would write a ${DB_PUSH.path} other than the one already made`)]);
      return false;
    }
    if (before === undefined) out.writes.push({ path: DB_PUSH.path, text });
    if (made.removes) addAll(out.removes, [DB_PUSH.shell]);
    if (made.followUp) out.followUps.push(`${file} "${name}": the target ref now comes from ${made.env} (it was ${made.ref})`);
    return true;
  };
  const pkg = input?.pkg?.scripts;
  const scripts = isRecord(pkg) ? packageShapesOut(pkg, input.dbPushSh, out, place) : null;
  if (scripts !== null) out.scripts = scripts;
  const makefile = typeof input?.makefile === 'string' ? makefileShapesOut(input.makefile, out, place) : null;
  if (makefile !== null) out.makefile = makefile;
  return out;
}
