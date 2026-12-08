// node "<skill-dir>/tools/place.mjs" <bundle>... [--to <dir>] [--replace]: copies
// the manifest's bundles into the git top level of the cwd, or below it under --to. Per file: placed (UTF-8, LF, no
// BOM, parent folders made), same (equal after CR stripping, no BOM), kept (differs), or replaced under --replace
// (migration only). Copy only: never a mode (hooks.mjs sets it), no git call but the top judgements and one
// check-ignore after the writes, no write outside the top or through a link at the destination, and every refusal
// before the first write. Then an ignored line per file written or matched that the destination's git ignores, and,
// unless the run places only scratch files, per gate file an earlier run placed there.
import { lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv, gitTopOf } from '../../templates/gates/hooks.mjs';
import { canon, capture, SetupError, slash } from '../../templates/gates/lib/proc.mjs';
import { insideTop, readText, writeText } from './files.mjs';

const USAGE = 'usage: node "<skill-dir>/tools/place.mjs" <bundle>... [--to <dir>] [--replace]';
const TEMPLATES = fileURLToPath(new URL('../../templates/', import.meta.url));
const MANIFEST = fileURLToPath(new URL('../../templates/gates/manifest.json', import.meta.url));
// The scratch-ignore bundle's folder: its files ignore themselves by design.
const SCRATCH = '.superpowers/';

// {bundles, to, replace}, or null for a usage error: at least one bundle, --to once with a value, --replace once.
function parseArgs(argv) {
  const bundles = [];
  let to;
  let replace = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--to') {
      const value = argv[i + 1];
      if (to !== undefined || value === undefined || value === '') return null;
      to = value;
      i += 1;
    } else if (arg === '--replace') {
      if (replace) return null;
      replace = true;
    } else if (arg.startsWith('-')) {
      return null;
    } else {
      bundles.push(arg);
    }
  }
  return bundles.length === 0 ? null : { bundles, to, replace };
}

// The cwd's canon git top. Refuses outside a work tree and below its top: an enclosing repo (a home-folder dotfiles
// git around a project with no .git yet, a monorepo above a package folder) is not this project's to write into.
function topOfCwd() {
  const cwd = process.cwd();
  const found = gitTopOf(canon(cwd));
  if (found === null) throw new SetupError('not inside a git work tree');
  const top = canon(found.top);
  if (!found.here) {
    throw new SetupError(`${slash(cwd)} is not the top of the git repository at ${slash(top)}; run git init here first`);
  }
  return top;
}

// statFn(file), null when nothing is there, 'blocked' when a folder on the way is a file (ENOTDIR).
function statOf(statFn, file) {
  try {
    return statFn(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    if (err.code === 'ENOTDIR') return 'blocked';
    throw err;
  }
}

// What is at dest: {state: 'file', nlink} (a regular file, compared; nlink its number of names), {state: 'absent'}
// (placed, parent folders made), or {state: 'kept'}: a link, live or dangling, a folder or any other non-file at dest,
// or a nearest existing parent that is not a folder (a file named .githooks where the hook goes, a --to naming a file,
// a dangling link). Nothing is removed or written through to make room. The walk up ends at top at the latest, a
// folder.
function stateOf(dest) {
  const found = statOf(lstatSync, dest);
  if (found !== null) return found !== 'blocked' && found.isFile() ? { state: 'file', nlink: found.nlink } : { state: 'kept' };
  for (let dir = path.dirname(dest); ; dir = path.dirname(dir)) {
    const parent = statOf(statSync, dir);
    if (parent !== null) return { state: parent !== 'blocked' && parent.isDirectory() ? 'absent' : 'kept' };
    if (statOf(lstatSync, dir) !== null) return { state: 'kept' };
  }
}

// Every file of the named bundles, the first listing of a destination winning, each checked to stay inside top and
// judged by stateOf, all before the first write. rel is built on the canon to, never on canon(dest), which would
// follow a link at the destination.
function planOf(names, to, top) {
  const { bundles } = JSON.parse(readText(MANIFEST).text);
  const unknown = names.find((name) => !Object.hasOwn(bundles, name) || !Array.isArray(bundles[name]));
  if (unknown !== undefined) throw new SetupError(`unknown bundle ${unknown}`);
  const plan = new Map();
  for (const name of names) {
    for (const entry of bundles[name]) {
      const dest = path.resolve(to, entry.to);
      if (plan.has(dest)) continue;
      const rel = slash(path.relative(top, dest));
      if (!insideTop(top, dest)) throw new SetupError(`${rel} resolves outside the git top level`);
      plan.set(dest, { src: path.join(TEMPLATES, entry.from), dest, rel, scratch: entry.to.startsWith(SCRATCH) });
    }
  }
  return [...plan.values()].map((item) => ({ ...item, ...stateOf(item.dest) }));
}

// One file: 'placed' | 'same' | 'kept' | 'replaced'. Anything stateOf calls kept stays kept even under --replace: a
// write would follow the link, and a folder or a user's file in the way is never removed. A file with another name (a
// hard link) is kept too: a write in place would change that name's bytes, wherever it lies.
function placeOne({ src, dest, state, nlink }, replace) {
  if (state === 'kept') return 'kept';
  if (state === 'absent') {
    writeText(dest, readText(src).text);
    return 'placed';
  }
  const source = readText(src).text;
  const have = readText(dest);
  if (!have.bom && have.text === source) return 'same';
  if (!replace || nlink > 1) return 'kept';
  writeText(dest, source);
  return 'replaced';
}

// Whether a folder on the way from dir (canon, so no link above it) to file is a link or holds a .git (a submodule or
// a nested repo): git takes no path behind a link, and check-ignore stops on a path inside a submodule.
function behindLink(dir, file) {
  const parts = path.relative(dir, file).split(path.sep);
  for (let i = 1; i < parts.length; i += 1) {
    const at = path.join(dir, ...parts.slice(0, i));
    if (lstatSync(at).isSymbolicLink() || statOf(lstatSync, path.join(at, '.git')) !== null) return true;
  }
  return false;
}

// Each manifest destination outside done and the scratch folder that already sits in to as a file, in manifest order:
// a file an earlier run placed before the rule that ignores it existed (check at stage 4 step 2, the language
// .gitignore at step 4), or one this run kept. A link, a folder or a path that cannot be read there is the user's.
// None when the run places only scratch files.
function earlierOf(plan, done, to, top) {
  if (!plan.some((item) => !item.scratch)) return [];
  const mine = new Set(done.map((item) => item.dest));
  const earlier = new Map();
  for (const entries of Object.values(JSON.parse(readText(MANIFEST).text).bundles)) {
    for (const entry of entries) {
      const dest = path.resolve(to, entry.to);
      if (mine.has(dest) || earlier.has(dest) || entry.to.startsWith(SCRATCH)) continue;
      let found;
      try {
        found = insideTop(top, dest) ? statOf(lstatSync, dest) : null;
      } catch {
        continue; // a link loop or a folder without search permission on the way
      }
      if (found === null || found === 'blocked' || !found.isFile()) continue;
      earlier.set(dest, { dest, rel: slash(path.relative(top, dest)), scratch: false });
    }
  }
  return [...earlier.values()];
}

// An ignored line for each of done (the files placed, same or replaced, then earlierOf's) that the git holding to
// ignores, in that order: git add refuses it. That git, not the cwd's, judges: an umbrella ignores its repo folders. Left out: the scratch
// folder's files, and a path behind a link, which check-ignore stops on. A tracked file is never reported.
function ignoredLines(done, to) {
  const checked = done.filter((item) => !item.scratch && !behindLink(to, item.dest));
  if (checked.length === 0) return [];
  const top = canon(gitTopOf(to).top);
  const asked = new Map(checked.map((item) => [slash(path.relative(top, item.dest)), item]));
  const input = [...asked.keys()].map((rel) => `${rel}\0`).join('');
  const r = capture('git', ['-C', top, 'check-ignore', '--stdin', '-z'], { env: gitEnv(top), input, trusted: true });
  if (r.status !== 0 && r.status !== 1) {
    // hooks.mjs git()'s rule: a warning can come before the line that says why.
    const said = r.stderr.toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
    const why = said.find((l) => /^(fatal|error): /.test(l)) ?? said[0];
    throw new SetupError(`git check-ignore failed in ${slash(top)} (exit ${r.status})${why === undefined ? '' : `: ${why}`}`);
  }
  const ignored = new Set(r.stdout.toString('utf8').split('\0'));
  return [...asked].filter(([rel]) => ignored.has(rel))
    .map(([, item]) => `ignored ${item.rel}: let git track it (a ! line after the rule that ignores it), then git add it`);
}

/** @param {string[]} argv  @returns {Promise<number>} 0 placed, same or replaced; 1 any kept or ignored; 2 usage or
 *  refused */
export async function main(argv) {
  const args = parseArgs(argv);
  if (args === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const top = topOfCwd();
  const to = canon(path.resolve(args.to ?? top));
  if (!insideTop(top, to)) throw new SetupError(`${slash(args.to)} is outside the git top level ${slash(top)}`);
  const plan = planOf(args.bundles, to, top);
  let kept = false;
  const lines = [];
  const done = [];
  let ignored = [];
  try {
    for (const item of plan) {
      const word = placeOne(item, args.replace);
      if (word === 'kept') kept = true;
      else done.push(item);
      lines.push(word === 'kept' ? `kept ${item.rel} (differs)` : `${word} ${item.rel}`);
    }
    ignored = ignoredLines([...done, ...earlierOf(plan, done, to, top)], to);
  } catch (err) {
    // A write that fails midway (a folder the user cannot write, a full disk) or a check-ignore that fails after the
    // writes: the lines name what was done.
    if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
    throw err;
  }
  process.stdout.write(`${[...lines, ...ignored].join('\n')}\n`);
  return kept || ignored.length > 0 ? 1 : 0;
}
