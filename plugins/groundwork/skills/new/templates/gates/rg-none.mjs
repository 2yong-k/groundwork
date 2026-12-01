// Usage: node scripts/rg-none.mjs <rg arguments>...
// A gate step that passes only when rg finds nothing: no match -> exit 0, a match -> exit 1 (matches printed),
// an rg error (missing dir, bad pattern) or no rg at all -> exit 2. It is one command, so it is safe anywhere
// in a gate list; a bare `! rg ...` passes when rg is missing or the dir is wrong.
// rg comes from a trusted PATH entry, else from Claude Code's own binary (CLAUDE_CODE_EXECPATH) started as rg.
import { SetupError, exitCodeOf, findRg, isMain, start } from './lib/proc.mjs';

const USAGE = 'usage: node scripts/rg-none.mjs <rg arguments>...';

// rg's exit as a promise. A spawn failure (a throw or an 'error' event) is a SetupError; the first outcome settles.
function runRg(rg, args) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = start(rg, args, { stdio: 'inherit' });
    } catch (err) {
      reject(typeof err.code === 'string' ? new SetupError(`rg: cannot start (${err.code})`) : err);
      return;
    }
    child.on('error', (err) => reject(new SetupError(`rg: cannot start (${err.code})`)));
    child.on('close', (code, signal) => resolve(exitCodeOf(code, signal)));
  });
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  if (argv.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const rg = findRg(process.env);
  if (rg === null) throw new SetupError('ripgrep (rg) is required');
  const status = await runRg(rg, argv);
  if (status === 1) return 0;
  if (status === 0) {
    process.stderr.write('rg-none: the matches above are not allowed\n');
    return 1;
  }
  return 2;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `rg-none: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
