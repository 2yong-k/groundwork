// Usage: node scripts/sync-tokens.mjs [--check] <source tokens.json> <dest repo>
// Sync: copies the source to <dest>/design/tokens.json and writes the copy's sha256 to
//       <dest>/design/tokens.source-sha256 (only after the copy succeeded).
// Check: SKIP (exit 0) when the source is absent (CI of another repo); "FAIL tokens drifted"
//        (exit 1) when the source or the copy no longer matches the recorded hash.
// Exit 2 on usage errors, a missing source or a failed copy during sync.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SetupError, isMain, slash } from './lib/proc.mjs';

const USAGE = 'usage: node scripts/sync-tokens.mjs [--check] <source tokens.json> <dest repo>';
const HINT = 'run node scripts/sync-tokens.mjs';

// A regular file, after following links.
function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

const sha256Of = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// A hash that cannot be read matches nothing, as an empty sha256sum output did in the bash version.
function hashOrNull(file) {
  try {
    return sha256Of(file);
  } catch {
    return null;
  }
}

// A hint argument as typed in any shell: a path holding an ASCII character outside A-Z a-z 0-9 _ . / : + = - gets
// double quotes (non-ASCII letters stay bare). The rest (space, & ; ( ) ' , @ # ~ [ ] * ? { } < > | ^) are literal
// inside double quotes in sh, bash, zsh, cmd and PowerShell, but break a bare argument in at least one of them.
// PowerShell also reads some non-ASCII characters as syntax: U+0085, U+00A0 and the Unicode space separators as
// blanks, U+2018-U+201B as single quotes; a path holding one gets double quotes too.
const BARE = /^[A-Za-z0-9_./:+=\u0080-\uffff-]*$/;
const PS_BLANK_OR_QUOTE = /[\u0085\u00a0\u1680\u2000-\u200a\u2018-\u201b\u2028\u2029\u202f\u205f\u3000]/;
const hintArg = (p) => (BARE.test(slash(p)) && !PS_BLANK_OR_QUOTE.test(p) ? slash(p) : `"${slash(p)}"`);

// cmd and PowerShell expand " % $ and a backtick inside double quotes, bash expands ! there (history), and PowerShell
// reads U+201C-U+201E as double quotes, which end one; so a path holding one cannot be quoted.
const unquotable = (p) => /["%$`!\u201c-\u201e]/.test(p);

// The sidecar's hash, or null when it cannot be read: no match, as an empty read was drift in the bash version.
function recordedHash(sidecar) {
  try {
    return readFileSync(sidecar, 'latin1').replace(/[ \t\n\v\f\r]/g, '');
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    return null;
  }
}

function driftLine(source, dest) {
  const bad = [source, dest].find(unquotable);
  if (bad !== undefined) return `${HINT} with the source and dest paths (${slash(bad)} needs quoting this hint cannot do)`;
  return `${HINT} ${hintArg(source)} ${hintArg(dest)}`;
}

function check(source, dest) {
  if (!isFile(source)) {
    process.stdout.write(`SKIP: source not found (${slash(source)})\n`);
    return 0;
  }
  const copy = join(dest, 'design', 'tokens.json');
  const sidecar = join(dest, 'design', 'tokens.source-sha256');
  if (!isFile(copy) || !isFile(sidecar)) {
    process.stdout.write(`FAIL tokens drifted: ${slash(dest)} has no synced design/tokens.json; ${HINT}\n`);
    return 1;
  }
  const recorded = recordedHash(sidecar);
  if (recorded === null || hashOrNull(source) !== recorded || hashOrNull(copy) !== recorded) {
    process.stdout.write(`FAIL tokens drifted: ${driftLine(source, dest)}\n`);
    return 1;
  }
  process.stdout.write('tokens in sync\n');
  return 0;
}

// One file-system step: a failure with a code (such as EACCES) is the setup error "<code>: <shown>"; anything else is
// a bug and keeps its stack.
function fsStep(shown, fn) {
  try {
    fn();
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    throw new SetupError(`${err.code}: ${shown}`);
  }
}

function sync(source, dest) {
  if (!isFile(source)) throw new SetupError(`source not found: ${slash(source)}`);
  const shownDir = `${slash(dest)}/design`;
  const shownCopy = `${shownDir}/tokens.json`;
  const copy = join(dest, 'design', 'tokens.json');
  fsStep(shownDir, () => mkdirSync(join(dest, 'design'), { recursive: true }));
  fsStep(shownCopy, () => copyFileSync(source, copy));
  let hash;
  try {
    hash = sha256Of(copy);
  } catch {
    throw new SetupError(`cannot hash ${shownCopy}`);
  }
  const sidecar = join(dest, 'design', 'tokens.source-sha256');
  fsStep(`${shownDir}/tokens.source-sha256`, () => writeFileSync(sidecar, `${hash}\n`));
  process.stdout.write(`synced ${slash(source)} -> ${shownCopy}\n`);
  return 0;
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  const checking = argv[0] === '--check';
  const args = checking ? argv.slice(1) : argv;
  if (args.length !== 2) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const [source, dest] = args;
  return checking ? check(source, dest) : sync(source, dest);
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `sync-tokens: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
