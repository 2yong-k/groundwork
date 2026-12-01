// Usage: node scripts/baseline.mjs <gate> [--key <re>] [--write] -- <command> [args...]
// The baseline gate: wraps any gate command so the violations a project already had stay listed in
// .baseline/<gate>.txt (sorted keys, one per line) and that list may only shrink. It works on the git that holds
// this script, wherever it is called from (from an umbrella root, node <repo>/scripts/baseline.mjs works on <repo>):
// the command runs from that git's top level with its output shown as is (both streams on stdout), the project's
// node_modules/.bin first on PATH.
// A failed run yields keys: with --key, each non-empty match of the JS regex as it is (on the output's bytes, one
// line at a time, the first alternative that matches); without it, each path-like token that names a file git
// knows (./ and x/../ folded, a \ read as /, so src/a.ts:3:5 and src/a.ts(3,5) are src/a.ts) - a file, never a
// line number. Keys are read from stdout and from stderr apart. A passing run has no keys, whatever it prints.
// A token ends at a blank or one of :<>"'`,;=| so a path holding one of those is never a key. Brackets and
// parentheses stay in it (app/[id]/page.tsx, app/(group)/x.tsx): the key is the first form git knows of the token
// as it is, without a trailing (N), . ) or ], and without one leading ( or [ and its closer. Each run of
// [A-Za-z0-9_@./+-] is a token too, so a path made only of those bytes is its file even with other bytes glued to
// it (->src/a.ts, src/a.ts's); a path holding other bytes (app/[id]/..., docs/resume.md) is not. Such a run can
// also be a fragment that names another file (b.ts in src/a=b.ts): that file becomes a key.
// Exit 1 on a key the list lacks (new violation), a line the base's list lacks (baseline grew), a line no longer
// reported (fixed but still listed), a listed file changed since the base (touched but still violating, file
// keys only), or a failed run with no key in its output. BASELINE_BASE (default HEAD) is the base ref; CI
// passes the pull request's base or the commit the push replaced, and needs the history (fetch-depth 0).
// --write rewrites the list from this run, but only to shrink it, or to create it when the base has none.
// No commit-message marker or switch turns a check off. A base with no list lets a list be created, even one
// deleted earlier, as a new .baseline/ file in the diff.
// Exit 0 pass, 1 gate failed, 2 usage or setup error.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SetupError, capture, exitCodeOf, isMain, resolveCommand, start, withPathFirst } from './lib/proc.mjs';
import { fromBytes, latin1Of, writeBytes } from './lib/text.mjs';

const USAGE = 'usage: node scripts/baseline.mjs <gate> [--key <re>] [--write] -- <command> [args...]';
const GATE_NAME = /^[a-z0-9][a-z0-9-]*$/;
// Wide tokens keep [] and (); narrow ones drop the bytes glued to a path. [:space:] spelt out, never \s.
const WIDE_TOKEN = /[^ \t\n\v\f\r:<>"'`,;=|]+/g;
const NARROW_TOKEN = /[A-Za-z0-9_@./+-]+/g;

// A bad command line: reported with the usage line, exit 2.
class UsageError extends Error {}

// The back-references in a regex source that name a group it does not have.
function hasDanglingBackReference(source) {
  const groups = new RegExp(`${source}|`).exec('').length - 1;
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      const digits = /^[1-9][0-9]*/.exec(source.slice(i + 1));
      if (!inClass && digits !== null && Number(digits[0]) > groups) return true;
      i++;
    } else if (inClass) {
      inClass = ch !== ']';
    } else {
      inClass = ch === '[';
    }
  }
  return false;
}

// The key pattern as a global regex on latin1 text. A POSIX class, a pattern JS cannot compile and a back-reference
// to a missing group are refused: an ERE spelling must not silently mean something else.
function compileKey(key) {
  const bad = new UsageError(`bad --key pattern: ${key}`);
  const source = latin1Of(key);
  if (/\[:[A-Za-z]+:\]/.test(source)) throw bad;
  let re;
  try {
    re = new RegExp(source, 'g');
  } catch {
    throw bad;
  }
  if (hasDanglingBackReference(source)) throw bad;
  return re;
}

// {gate, key (a RegExp or null), write, command}; anything off is a UsageError, found before the command runs.
function parseArgs(argv) {
  if (argv.length === 0) throw new UsageError('no gate');
  const [gate, ...rest] = argv;
  if (!GATE_NAME.test(gate)) throw new UsageError(`bad gate name: ${gate}`);
  let key = null;
  let write = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--') {
      const command = rest.slice(i + 1);
      if (command.length === 0) throw new UsageError('no command after --');
      return { gate, key, write, command };
    }
    if (arg === '--write') {
      write = true;
    } else if (arg === '--key') {
      const pattern = rest[++i] ?? '';
      if (pattern === '' || pattern === '--') throw new UsageError('--key needs a pattern');
      key = compileKey(pattern);
    } else {
      throw new UsageError(`unexpected argument: ${arg}`);
    }
  }
  throw new UsageError('no -- before the command');
}

// Runs the command with both streams shown on our stdout as they arrive, and kept apart. A spawn failure (a throw
// or an 'error' event) is a SetupError; the first outcome settles.
function runCommand(resolved, name, args, options) {
  return new Promise((resolve, reject) => {
    const fail = (err) => new SetupError(`${name}: cannot start (${err.code})`);
    let child;
    try {
      child = start(resolved, args, options);
    } catch (err) {
      reject(typeof err.code === 'string' ? fail(err) : err);
      return;
    }
    const out = [];
    const errs = [];
    const keep = (chunks) => (chunk) => {
      chunks.push(chunk);
      process.stdout.write(chunk);
    };
    child.stdout.on('data', keep(out));
    child.stderr.on('data', keep(errs));
    child.on('error', (err) => reject(fail(err)));
    child.on('close', (code, signal) =>
      resolve({ status: exitCodeOf(code, signal), stdout: Buffer.concat(out), stderr: Buffer.concat(errs) }),
    );
  });
}

// --- path tokens: ports of fold, trail, unwrap and known_form ---

// The path with ./ and x/../ folded, or '' for an absolute path, one that climbs out of the top, or an empty one.
function fold(p) {
  if (p.startsWith('/')) return '';
  const kept = [];
  for (const seg of p.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..' && kept.length > 0 && kept[kept.length - 1] !== '..') kept.pop();
    else kept.push(seg);
  }
  return kept.join('/');
}

// A path ending a sentence, a bracket, or a location like (3).
function trail(s) {
  return s.replace(/\([0-9]+\)\.*$/, '').replace(/[\].)]+$/, '');
}

// (path) or [path], maybe with a dot after it.
function unwrap(s) {
  const open = s[0];
  if (open !== '(' && open !== '[') return '';
  const close = open === '(' ? ')' : ']';
  const inner = s.slice(1).replace(/\.+$/, '');
  return inner.endsWith(close) ? inner.slice(0, -1) : inner;
}

// The first form of a token - as it is, trail() and unwrap() - that names a known file once folded, or ''.
function keyOfToken(token, known) {
  for (const form of [token, trail(token), unwrap(token)]) {
    const p = fold(form);
    if (p !== '' && known.has(p)) return p;
  }
  return '';
}

// The keys in one stream of a failed run, as latin1 text. Colors and CR glue to a key, so both go first.
function keysOfStream(bytes, key, known) {
  const text = fromBytes(bytes).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replaceAll('\r', '');
  const keys = new Set();
  if (key !== null) {
    for (const line of text.split('\n')) {
      for (const m of line.matchAll(key)) if (m[0] !== '') keys.add(m[0]);
    }
    return keys;
  }
  // (3,5) after a path is :3:5, and a Windows path src\a.ts is src/a.ts
  const located = text.replace(/\(([0-9]+),([0-9]+)\)/g, ':$1:$2').replaceAll('\\', '/');
  const tokens = new Set([...(located.match(WIDE_TOKEN) ?? []), ...(located.match(NARROW_TOKEN) ?? [])]);
  for (const token of tokens) {
    const found = keyOfToken(token, known);
    if (found !== '') keys.add(found);
  }
  return keys;
}

// Every name git knows or would add: untracked files count, a new file is checked too. -z: no quoting.
function knownFiles(git) {
  const r = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (r.status !== 0) throw new SetupError('git ls-files failed');
  return new Set(fromBytes(r.stdout).split('\0').filter((name) => name !== ''));
}

// --- sets: each is an array of unique latin1 keys in byte order ---

const sortedUnique = (items) => [...new Set(items)].sort();
const minus = (a, b) => {
  const drop = new Set(b);
  return a.filter((k) => !drop.has(k));
};
const both = (a, b) => {
  const keep = new Set(b);
  return a.filter((k) => keep.has(k));
};

// The keys of a list file's bytes: every CR gone, empty lines dropped.
function keysOfList(bytes) {
  return sortedUnique(fromBytes(bytes).replaceAll('\r', '').split('\n').filter((line) => line !== ''));
}

// An fs error (one with a code) as the setup error "<what> (<code>)"; anything else propagates.
function fsError(err, what) {
  if (typeof err?.code !== 'string') return err;
  return new SetupError(`${what} (${err.code})`);
}

// No list in the work tree: empty, unless its folder (.baseline) is no folder. POSIX stat says ENOTDIR for a path
// through a regular file, win32 says ENOENT; both are 'cannot read <list> (ENOTDIR)', exit 2.
function absentList(file, list) {
  let folder;
  try {
    folder = statSync(dirname(file), { throwIfNoEntry: false });
  } catch (err) {
    throw fsError(err, `cannot read ${list}`);
  }
  if (folder !== undefined && !folder.isDirectory()) throw new SetupError(`cannot read ${list} (ENOTDIR)`);
  return [];
}

// B: the list in the work tree (empty when deleted). Any other stat error, such as ENOTDIR when .baseline is a file,
// cannot read it: exit 2.
function readWorkList(file, list) {
  let info;
  try {
    info = statSync(file);
  } catch (err) {
    if (err?.code === 'ENOENT') return absentList(file, list);
    throw fsError(err, `cannot read ${list}`);
  }
  if (!info.isFile()) throw new SetupError(`${list} is not a file`);
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    throw fsError(err, `cannot read ${list}`);
  }
  return keysOfList(bytes);
}

// The list at the base, or null when the base has none.
function readBaseList(git, base, sha, list) {
  const entry = git(['ls-tree', sha, '--', list]);
  if (entry.status !== 0) throw new SetupError(`cannot read the tree of ${base}`);
  if (entry.stdout.length === 0) return null;
  const blob = git(['cat-file', 'blob', `${sha}:${list}`]);
  if (blob.status !== 0) throw new SetupError(`${list} at ${base} is not a file`);
  return keysOfList(blob.stdout);
}

// T: files changed since the base (staged, unstaged or committed) plus untracked ones.
function changedFiles(git, base, sha) {
  const diff = git(['diff', '-z', '--name-only', sha, '--']);
  if (diff.status !== 0) throw new SetupError(`git diff against ${base} failed`);
  const others = git(['ls-files', '-z', '--others', '--exclude-standard']);
  if (others.status !== 0) throw new SetupError('git ls-files failed');
  return sortedUnique([...fromBytes(diff.stdout).split('\0'), ...fromBytes(others.stdout).split('\0')].filter((n) => n !== ''));
}

// Prints one problem line per key; returns how many.
function report(gate, problem, keys) {
  for (const k of keys) writeBytes(process.stdout, `baseline ${gate}: ${problem}: ${k}\n`);
  return keys.length;
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`baseline: ${err.message}\n${USAGE}\n`);
    return 2;
  }
  const { gate, key, write, command } = parsed;

  // The folder above scripts/, not the cwd: git asked from scripts/ itself would name scripts/ as the top when the
  // caller's environment sets GIT_DIR.
  const home = join(dirname(fileURLToPath(import.meta.url)), '..');
  const toplevel = capture('git', ['-C', home, 'rev-parse', '--show-toplevel'], { trusted: true });
  if (toplevel.status !== 0) throw new SetupError('not inside a git work tree');
  const top = toplevel.stdout.toString('utf8').replace(/\r?\n$/, '');
  const git = (args) => capture('git', ['-C', top, ...args], { trusted: true });
  // set but empty is no base, not HEAD: CI must not compare a commit with itself
  const base = process.env.BASELINE_BASE ?? 'HEAD';
  const resolvedBase = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  if (resolvedBase.status !== 0) throw new SetupError(`base ${base} not found (CI: checkout with fetch-depth 0)`);
  const sha = resolvedBase.stdout.toString('utf8').trim();
  const list = `.baseline/${gate}.txt`;
  const listFile = join(top, '.baseline', `${gate}.txt`);

  // The project's own tools come first, as a package manager's exec put them.
  const bin = join(top, 'node_modules', '.bin');
  const env = existsSync(bin) ? withPathFirst(process.env, bin) : process.env;
  const resolved = resolveCommand(command[0], { env, cwd: top });
  if (resolved === null) throw new SetupError(`command not found: ${command[0]}`);
  const ran = await runCommand(resolved, command[0], command.slice(1), { env, cwd: top, stdio: ['inherit', 'pipe', 'pipe'] });

  // V: the keys in the output of a failed run.
  let violations = [];
  if (ran.status !== 0) {
    const known = key === null ? knownFiles(git) : null;
    violations = sortedUnique([...keysOfStream(ran.stdout, key, known), ...keysOfStream(ran.stderr, key, known)]);
    if (violations.length === 0) {
      process.stdout.write(`baseline ${gate}: the command failed but no key was found in its output\n`);
      return 1;
    }
  }

  const listed = readWorkList(listFile, list);
  const baseListed = readBaseList(git, base, sha, list);
  const changed = key === null ? changedFiles(git, base, sha) : [];

  if (write) {
    // a new list where the base has none, otherwise only a list within the base's
    if (baseListed !== null && report(gate, 'would grow', minus(violations, baseListed)) > 0) return 1;
    const bytes = Buffer.from(violations.map((k) => `${k}\n`).join(''), 'latin1');
    try {
      mkdirSync(join(top, '.baseline'), { recursive: true });
      writeFileSync(listFile, bytes);
    } catch (err) {
      throw fsError(err, `cannot write ${list}`);
    }
    process.stdout.write(`baseline ${gate}: wrote ${violations.length} key(s) to ${list}\n`);
    return 0;
  }

  let problems = report(gate, 'new violation', minus(violations, listed));
  if (baseListed !== null) problems += report(gate, 'baseline grew', minus(listed, baseListed));
  problems += report(gate, 'fixed but still listed', minus(listed, violations));
  if (key === null) problems += report(gate, 'touched but still violating', both(both(violations, listed), changed));
  if (problems > 0) return 1;
  if (ran.status !== 0) process.stdout.write(`baseline ${gate}: passed; every key the command failed on is listed in ${list}\n`);
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `baseline: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
