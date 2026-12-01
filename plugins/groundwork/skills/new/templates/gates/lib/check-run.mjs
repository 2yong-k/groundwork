// The gate runner behind node scripts/check.mjs [<list>] [--base <ref>] [--list]: it reads
// scripts/check.json, expands one list, finds every step's command, wires the hooks, then runs the steps in order at
// the project root and stops at the first that fails, with its exit code. Root = the parent of the folder holding
// check.mjs. scripts/check.mjs (the Node floor guard) imports this file and calls main; migrate checks each check.json
// it writes with parseLists and expandList. Node stdlib, ./proc.mjs, ./text.mjs and ../hooks.mjs only; importing it
// runs nothing and prints nothing.
import { isUtf8 } from 'node:buffer';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wireHooks } from '../hooks.mjs';
import { resolveCommand, run, SetupError, slash, withPathFirst } from './proc.mjs';
import { latin1Of, writeBytes } from './text.mjs';

/** @typedef {{name: string, run: string[], env?: Record<string,string>, why?: string}} Step */

const FILE = 'scripts/check.json';
const USAGE = 'usage: node scripts/check.mjs [<list>] [--base <ref>] [--list]';
const LIST_NAME = /^[a-z][a-z0-9-]*$/;
const STEP_NAME = /^[a-z0-9][a-z0-9-]*$/;
const STEP_KEYS = ['name', 'run', 'env', 'why'];
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };

// --- check.json: syntax and schema (7.1.2) ---

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// A key in a JSON path: $.name, or $["a b"] for a key that is not a plain word.
const keyPath = (base, key) => (/^[A-Za-z0-9_-]+$/.test(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`);

const JSON_SPACE = ' \t\n\r';
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const LITERALS = { t: 'true', f: 'false', n: 'null' };

// Each scan function takes the text and an offset and returns {ok, at}: at is just past what it read, or where the
// text goes wrong (s.length when the input ends too soon).

// A string that starts at i (s[i] is '"').
function scanString(s, i) {
  let at = i + 1;
  while (at < s.length && s[at] !== '"') {
    const escape = s[at] === '\\' ? s[at + 1] : null;
    if (s[at] < ' ') return { ok: false, at };
    if (escape === null) {
      at += 1;
    } else if (escape === 'u') {
      let hex = at + 2;
      while (hex < at + 6 && /^[0-9A-Fa-f]$/.test(s[hex] ?? '')) hex += 1;
      if (hex < at + 6) return { ok: false, at: Math.min(hex, s.length) };
      at = hex;
    } else if (escape !== undefined && '"\\/bfnrt'.includes(escape)) {
      at += 2;
    } else {
      return { ok: false, at: Math.min(at + 1, s.length) };
    }
  }
  return at < s.length ? { ok: true, at: at + 1 } : { ok: false, at: s.length };
}

// A string, number, true, false or null at i.
function scanScalar(s, i) {
  if (s[i] === '"') return scanString(s, i);
  NUMBER.lastIndex = i;
  if (NUMBER.test(s)) return { ok: true, at: NUMBER.lastIndex };
  const word = LITERALS[s[i]];
  if (word === undefined) return { ok: false, at: i };
  for (let k = 0; k < word.length; k += 1) {
    if (s[i + k] !== word[k]) return { ok: false, at: Math.min(i + k, s.length) };
  }
  return { ok: true, at: i + word.length };
}

// An object key and its colon at i.
function scanKey(s, i) {
  if (s[i] !== '"') return { ok: false, at: i };
  const key = scanString(s, i);
  if (!key.ok) return key;
  let at = key.at;
  while (at < s.length && JSON_SPACE.includes(s[at])) at += 1;
  return s[at] === ':' ? { ok: true, at: at + 1 } : { ok: false, at: Math.min(at, s.length) };
}

// One move from state at i (no whitespace there). States: value, value-or-close (just after '['), key,
// key-or-close (just after '{'), after (a value ended). stack holds the closers still owed.
// Returns {ok, at, state}: the next state, or ok false where the text goes wrong.
function scanStep(s, i, state, stack) {
  const ch = s[i];
  const closer = stack[stack.length - 1];
  if ((state === 'after' || state.endsWith('-or-close')) && ch === closer) {
    stack.pop();
    return { ok: true, at: i + 1, state: 'after' };
  }
  if (state === 'after') {
    return ch === ',' ? { ok: true, at: i + 1, state: closer === '}' ? 'key' : 'value' } : { ok: false, at: i };
  }
  if (state === 'key' || state === 'key-or-close') return { ...scanKey(s, i), state: 'value' };
  if (ch === '{' || ch === '[') {
    stack.push(ch === '{' ? '}' : ']');
    return { ok: true, at: i + 1, state: ch === '{' ? 'key-or-close' : 'value-or-close' };
  }
  return { ...scanScalar(s, i), state: 'after' };
}

// Where a minimal JSON reader first fails on s: an offset, s.length when the input ends too soon, or -1 when it
// finds nothing wrong.
function badOffset(s) {
  const stack = [];
  let state = 'value';
  let i = 0;
  for (;;) {
    while (i < s.length && JSON_SPACE.includes(s[i])) i += 1;
    if (state === 'after' && stack.length === 0) return i < s.length ? i : -1;
    if (i >= s.length) return s.length;
    const next = scanStep(s, i, state, stack);
    if (!next.ok) return next.at;
    ({ state, at: i } = next);
  }
}

// "position <at> (line <l> column <c>)" for an offset in s.
function positionOf(s, at) {
  const lineStart = s.lastIndexOf('\n', at - 1) + 1;
  const line = s.slice(0, lineStart).split('\n').length;
  return `position ${at} (line ${line} column ${at - lineStart + 1})`;
}

// V8's message, with the position appended when it names none (Node 22 names none for an unexpected token or end).
function withPosition(message, s) {
  if (/position \d+/.test(message)) return message;
  const at = badOffset(s);
  if (at < 0) return message;
  return `${message} at ${positionOf(s, at)}`;
}

// The first key given twice in one object of s, which JSON.parse has read: {key, at}, or null. JSON.parse keeps the
// last of two equal keys, so the first value would vanish unseen. Keys compare decoded ("\u0063heck" is "check").
function repeatedKey(s) {
  const stack = [];
  const keys = []; // beside stack: a Set of the keys read so far for an object, null for an array
  let state = 'value';
  let i = 0;
  for (;;) {
    while (i < s.length && JSON_SPACE.includes(s[i])) i += 1;
    if (i >= s.length || (state === 'after' && stack.length === 0)) return null;
    if ((state === 'key' || state === 'key-or-close') && s[i] === '"') {
      const key = JSON.parse(s.slice(i, scanString(s, i).at));
      const seen = keys[keys.length - 1];
      if (seen.has(key)) return { key, at: i };
      seen.add(key);
    }
    const depth = stack.length;
    const next = scanStep(s, i, state, stack);
    if (!next.ok) throw new Error(`check-run: the JSON scanner stops at ${i} where JSON.parse read on`);
    if (stack.length > depth) keys.push(stack[stack.length - 1] === '}' ? new Set() : null);
    else if (stack.length < depth) keys.pop();
    ({ state, at: i } = next);
  }
}

function checkStep(entry, at, fail) {
  for (const key of Object.keys(entry)) {
    if (!STEP_KEYS.includes(key)) throw fail(keyPath(at, key), 'not a step key (name, run, env, why)');
  }
  if (typeof entry.name !== 'string' || !STEP_NAME.test(entry.name)) {
    throw fail(`${at}.name`, `must be a string matching ${STEP_NAME.source}`);
  }
  if (!Array.isArray(entry.run) || entry.run.length === 0) {
    throw fail(`${at}.run`, 'must be a non-empty array of strings');
  }
  entry.run.forEach((arg, i) => {
    if (typeof arg !== 'string') throw fail(`${at}.run[${i}]`, 'must be a string');
  });
  if (Object.hasOwn(entry, 'env')) {
    if (!isObject(entry.env)) throw fail(`${at}.env`, 'must be an object of strings');
    for (const [name, value] of Object.entries(entry.env)) {
      if (typeof value !== 'string') throw fail(keyPath(`${at}.env`, name), 'must be a string');
    }
  }
  if (Object.hasOwn(entry, 'why') && typeof entry.why !== 'string') throw fail(`${at}.why`, 'must be a string');
}

function checkLists(data, fail) {
  if (!isObject(data)) throw fail('$', 'must be an object of lists');
  for (const [name, entries] of Object.entries(data)) {
    const at = keyPath('$', name);
    if (!LIST_NAME.test(name)) throw fail(at, `a list name must match ${LIST_NAME.source}`);
    if (!Array.isArray(entries)) throw fail(at, 'must be an array of steps and list names');
    entries.forEach((entry, i) => {
      if (typeof entry === 'string') return;
      if (!isObject(entry)) throw fail(`${at}[${i}]`, 'must be a list name or a step object');
      checkStep(entry, `${at}[${i}]`, fail);
    });
  }
  if (!Object.hasOwn(data, 'check')) throw fail('$.check', 'the check list is required');
}

/**
 * The lists of a check.json text; a BOM is dropped, CRLF is whitespace. file names the text in messages.
 * @returns {Record<string, (string|Step)[]>}  SetupError for bad JSON or a key given twice in one object (naming its
 *   position) or a schema error (naming its JSON path)
 */
export function parseLists(text, file) {
  const s = text.startsWith('\uFEFF') ? text.slice(1) : text;
  let data;
  try {
    data = JSON.parse(s);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new SetupError(`${file} is not valid JSON: ${withPosition(err.message, s)}`);
  }
  const twice = repeatedKey(s);
  if (twice !== null) {
    throw new SetupError(`${file}: key ${JSON.stringify(twice.key)} appears twice at ${positionOf(s, twice.at)}`);
  }
  checkLists(data, (at, what) => new SetupError(`${file}: ${at}: ${what}`));
  return data;
}

/**
 * The steps of list name, includes expanded in place. lists comes from parseLists.
 * @returns {Step[]}  SetupError for an unknown or empty list, a cycle, or a step name twice
 */
export function expandList(lists, name) {
  const steps = [];
  const names = new Set();
  const walk = (list, trail) => {
    if (trail.includes(list)) {
      throw new SetupError(`list ${list} includes itself: ${[...trail.slice(trail.indexOf(list)), list].join(' -> ')}`);
    }
    if (!Object.hasOwn(lists, list)) throw new SetupError(`no list ${list} in ${FILE}`);
    if (lists[list].length === 0) throw new SetupError(`list ${list} is empty`);
    for (const entry of lists[list]) {
      if (typeof entry === 'string') {
        walk(entry, [...trail, list]);
      } else if (names.has(entry.name)) {
        throw new SetupError(`step ${entry.name} appears twice in list ${name}`);
      } else {
        names.add(entry.name);
        steps.push(entry);
      }
    }
  };
  walk(name, []);
  return steps;
}

// --- the run (7.1.3) ---

// A line of names, paths or check.json text, written as its UTF-8 bytes.
const say = (stream, line) => writeBytes(stream, latin1Of(`${line}\n`));

// say, settled once the stream has handed the bytes on: the step shares the stream and must print after its line.
// Buffer.from(line) is say's bytes: the latin1 round trip is the identity.
const sayBefore = (stream, line) => new Promise((resolve) => {
  stream.write(Buffer.from(`${line}\n`), resolve);
});

// False only when there is no such folder (ENOENT, ENOTDIR); a folder that cannot be read is a SetupError, so the
// steps never fall back to the caller's PATH in silence. An error without a code propagates.
function isDir(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
    throw new SetupError(`cannot read ${slash(dir)} (${err.code})`);
  }
}

// [<list>] [--base <ref>] [--list] in any order, or null for anything else.
function parseArgs(argv) {
  const args = { list: undefined, base: undefined, listOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list' && !args.listOnly) {
      args.listOnly = true;
    } else if (arg === '--base' && args.base === undefined && i + 1 < argv.length) {
      i += 1;
      args.base = argv[i];
    } else if (!arg.startsWith('-') && args.list === undefined) {
      args.list = arg;
    } else {
      return null;
    }
  }
  return args;
}

// The check.json text. Bytes that are not UTF-8 (Windows PowerShell 5.1's Set-Content writes ANSI) are refused: a lossy
// decode would turn them into U+FFFD and run a step with an argument nobody wrote.
function readLists(scripts) {
  let bytes;
  try {
    bytes = readFileSync(path.join(scripts, 'check.json'));
  } catch (err) {
    if (typeof err.code !== 'string') throw err;
    throw new SetupError(`cannot read ${FILE} (${err.code})`);
  }
  if (!isUtf8(bytes)) throw new SetupError(`${FILE} is not UTF-8; save it as UTF-8`);
  return bytes.toString('utf8');
}

// Whether <root>/node_modules/.bin is a folder the lookup can search. A .bin it cannot search (no x bit) is a
// SetupError: a lookup skips it and would run the caller's PATH tool in silence. win32 checks only that it exists.
function searchableBin(bin) {
  if (!isDir(bin)) return false;
  try {
    accessSync(bin, constants.X_OK);
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    throw new SetupError(`cannot read ${slash(bin)} (${err.code})`);
  }
  return true;
}

// The env every step starts from: <root>/node_modules/.bin first on PATH when it exists, BASELINE_BASE from --base.
function baseEnv(root, base) {
  const bin = path.join(root, 'node_modules', '.bin');
  const env = searchableBin(bin) ? withPathFirst(process.env, bin) : { ...process.env };
  if (base !== undefined) env.BASELINE_BASE = base;
  return env;
}

// A step with its env and its command: resolved is null when the command is not found or refused, and refused then
// holds a refusal's reason (a win32 WSL bash, a POSIX path without the exec bit).
function plan(step, env, root) {
  const stepEnv = step.env === undefined ? env : { ...env, ...step.env };
  try {
    return { step, env: stepEnv, resolved: resolveCommand(step.run[0], { env: stepEnv, cwd: root }), refused: null };
  } catch (err) {
    if (!(err instanceof SetupError)) throw err;
    return { step, env: stepEnv, resolved: null, refused: err.message };
  }
}

// --list: a line per step, then its why, and nothing else (a refused command is NOT FOUND too). 0, or 2 when a
// command is missing.
function showList(planned) {
  for (const { step, resolved } of planned) {
    const target = resolved === null ? 'NOT FOUND' : slash(resolved.file);
    say(process.stdout, `${step.name}: ${JSON.stringify(step.run)} -> ${target}`);
    if (step.why !== undefined) say(process.stdout, `  why: ${step.why}`);
  }
  return planned.every((p) => p.resolved !== null) ? 0 : 2;
}

// Every missing command named before anything runs, with the install hint when node_modules is missing and an install
// list exists (not while that list runs: the hint would name the run that just failed). True when none is missing.
function allFound(planned, lists, list, root) {
  const missing = planned.filter((p) => p.resolved === null);
  for (const { step, refused } of missing) {
    say(process.stderr, `check: step ${step.name}: ${refused ?? `${step.run[0]}: command not found`}`);
  }
  if (missing.length === 0) return true;
  if (list !== 'install' && !isDir(path.join(root, 'node_modules')) && Object.hasOwn(lists, 'install')) {
    say(process.stderr, 'check: run node scripts/check.mjs install first');
  }
  return false;
}

// The hooks step: wireHooks' lines, then 0, or its FAIL code. A throw keeps the lines done before it.
function wire(root) {
  say(process.stdout, 'check: hooks');
  let result;
  try {
    result = wireHooks({ stage: false, root });
  } catch (err) {
    if (Array.isArray(err?.lines)) for (const line of err.lines) say(process.stdout, line);
    throw err;
  }
  for (const line of result.lines) say(process.stdout, line);
  if (result.code !== 0) say(process.stderr, `check: hooks failed (exit ${result.code})`);
  return result.code;
}

// One step to its end: 0, its exit code (128 + n for a signal) after its failed line, 2 when it cannot start, or
// 130/143 for an INT or TERM that came meanwhile. Such a signal is only noted: the step got it too (one console).
async function runStep({ step, env }, root) {
  await sayBefore(process.stdout, `check: ${step.name}`);
  let noted = null;
  const note = (signal) => {
    noted ??= signal;
  };
  process.on('SIGINT', note);
  process.on('SIGTERM', note);
  let code;
  try {
    code = await run(step.run, { env, cwd: root, stdio: 'inherit' });
  } catch (err) {
    if (!(err instanceof SetupError)) throw err;
    say(process.stderr, `check: step ${step.name}: ${err.message}`);
    return 2;
  } finally {
    process.off('SIGINT', note);
    process.off('SIGTERM', note);
  }
  if (noted !== null) return SIGNAL_EXIT[noted];
  if (code !== 0) say(process.stderr, `check: ${step.name} failed (exit ${code})`);
  return code;
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  const args = parseArgs(argv);
  if (args === null) {
    say(process.stderr, USAGE);
    return 2;
  }
  if (args.base === '') throw new SetupError('--base needs a ref');
  const scripts = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const root = path.dirname(scripts);
  const list = args.list ?? 'check';
  const lists = parseLists(readLists(scripts), FILE);
  const env = baseEnv(root, args.base);
  const planned = expandList(lists, list).map((step) => plan(step, env, root));
  if (args.listOnly) return showList(planned);
  if (!allFound(planned, lists, list, root)) return 2;
  const hooks = wire(root);
  if (hooks !== 0) return hooks;
  for (const item of planned) {
    const code = await runStep(item, root);
    if (code !== 0) return code;
  }
  say(process.stdout, `check: ${list} passed (${planned.length} steps)`);
  return 0;
}
