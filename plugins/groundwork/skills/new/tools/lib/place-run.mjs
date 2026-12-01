// node "<skill-dir>/tools/place.mjs" <bundle>... [--to <dir>] [--replace]: copies
// the manifest's bundles into the git top level of the cwd, or below it under --to. Per file: placed (UTF-8, LF, no
// BOM, parent folders made), same (equal after CR stripping, no BOM), kept (differs), or replaced under --replace
// (migration only). Copy only: never a mode (hooks.mjs sets it), no git call but the top judgement, no write
// outside the top or through a link at the destination, and every check before the first write.
import { lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitTopOf } from '../../templates/gates/hooks.mjs';
import { canon, SetupError, slash } from '../../templates/gates/lib/proc.mjs';
import { insideTop, readText, writeText } from './files.mjs';

const USAGE = 'usage: node "<skill-dir>/tools/place.mjs" <bundle>... [--to <dir>] [--replace]';
const TEMPLATES = fileURLToPath(new URL('../../templates/', import.meta.url));
const MANIFEST = fileURLToPath(new URL('../../templates/gates/manifest.json', import.meta.url));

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
      plan.set(dest, { src: path.join(TEMPLATES, entry.from), dest, rel });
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

/** @param {string[]} argv  @returns {Promise<number>} 0 placed, same or replaced; 1 any kept; 2 usage or refused */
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
  try {
    for (const item of plan) {
      const word = placeOne(item, args.replace);
      if (word === 'kept') kept = true;
      lines.push(word === 'kept' ? `kept ${item.rel} (differs)` : `${word} ${item.rel}`);
    }
  } catch (err) {
    // A write that fails midway (a folder the user cannot write, a full disk): the lines name what was done.
    if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
    throw err;
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  return kept ? 1 : 0;
}
