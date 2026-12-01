// Usage: node scripts/check-banned.mjs <patterns.txt> <dir>...
// Fails (exit 1) and prints "file:line: <pattern>" for every line matching a banned pattern.
// A line containing "banned-ok:" is skipped. Exit 2 on usage, no rg, an rg without PCRE2, a missing patterns file,
// an rg error, or an rg match whose output holds no line in the file:line form (an rg config can change the output).
// rg comes from a trusted PATH entry, else from Claude Code's own binary started as rg.
// rg runs with --null, so a ':' in a folder name cannot cut the path from the line number.
import { statSync, readFileSync } from 'node:fs';
import { SetupError, exitCodeOf, findRg, isMain, slash, start } from './lib/proc.mjs';
import { fromBytes, latin1Of, lines, writeBytes } from './lib/text.mjs';

const USAGE = 'usage: node scripts/check-banned.mjs <patterns.txt> <dir>...';
const NO_PCRE2 =
  'this ripgrep has no PCRE2 support; install a build with PCRE2; see the Requirements section of the groundwork README';

// rg to the end with both streams whole. A spawn failure (a throw or an 'error' event) is a SetupError; the first
// outcome settles.
function runRg(rg, args) {
  return new Promise((resolve, reject) => {
    const fail = (err) => new SetupError(`rg: cannot start (${err.code})`);
    let child;
    try {
      child = start(rg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      reject(typeof err.code === 'string' ? fail(err) : err);
      return;
    }
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));
    child.on('error', (e) => reject(fail(e)));
    child.on('close', (code, signal) =>
      resolve({ status: exitCodeOf(code, signal), stdout: Buffer.concat(outChunks), stderr: Buffer.concat(errChunks) }),
    );
  });
}

// The patterns of a file: comments and blank lines dropped, a BOM and one CR per line gone. A file that cannot be
// read (an fs error) is a SetupError; anything else propagates.
function readPatterns(file) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    throw new SetupError(`cannot read patterns file: ${slash(file)} (${err.code})`);
  }
  return lines(bytes.toString('utf8')).filter((p) => p !== '' && !p.startsWith('#'));
}

// One rg output line "path NUL line:text" as {path, line, text}, or null for a line of another shape.
function parseHit(hit) {
  const nul = hit.indexOf('\0');
  if (nul < 0) return null;
  const rest = hit.slice(nul + 1);
  const colon = rest.indexOf(':');
  if (colon < 0) return null;
  return { path: hit.slice(0, nul), line: rest.slice(0, colon), text: rest.slice(colon + 1) };
}

// Writes the report line of every hit in one pattern's rg output; true when one was written. A match (exit 0) whose
// output holds no line in the hit form is a SetupError: an rg config (RIPGREP_CONFIG_PATH) changed the output and the
// hits would be lost. Other lines beside real hits (a binary file's warning) are only skipped.
function report(stdout, pattern) {
  let parsed = 0;
  let found = false;
  for (const raw of fromBytes(stdout).split('\n')) {
    const hit = parseHit(raw);
    if (hit === null) continue;
    parsed += 1;
    if (hit.text.includes('banned-ok:')) continue;
    writeBytes(process.stdout, `${slash(hit.path)}:${hit.line}: ${latin1Of(pattern)}\n`);
    found = true;
  }
  if (parsed === 0) {
    throw new SetupError(
      `rg matched ${pattern} but printed no file:line hit; an rg config (RIPGREP_CONFIG_PATH) may change its output`,
    );
  }
  return found;
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  if (argv.length < 2) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const rg = findRg(process.env);
  if (rg === null) throw new SetupError('ripgrep (rg) is required');
  const [file, ...dirs] = argv;
  let isFile = false;
  try {
    isFile = statSync(file).isFile();
  } catch {
    // a missing or unreadable path is not a patterns file
  }
  if (!isFile) throw new SetupError(`no such patterns file: ${slash(file)}`);
  if ((await runRg(rg, ['--pcre2-version'])).status !== 0) throw new SetupError(NO_PCRE2);

  let found = false;
  for (const pattern of readPatterns(file)) {
    const args = ['-n', '-H', '--no-heading', '--null', '--path-separator', '/', '--pcre2', '-e', pattern, '--', ...dirs];
    const r = await runRg(rg, args);
    process.stderr.write(r.stderr);
    if (r.status >= 2) return 2;
    if (r.status !== 0) continue;
    if (report(r.stdout, pattern)) found = true;
  }
  return found ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `check-banned: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
