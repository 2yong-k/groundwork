// The file helpers place, state and migrate share: the git top of a folder, the inside-the-top
// test every writer makes before it writes (a writer also lstat's what it writes), and one style-keeping text reader
// and writer. New files are UTF-8, LF, no BOM; an edited file keeps its BOM and line endings when its reader's style
// is passed back to writeText.
// Node stdlib and the gates' proc.mjs and hooks.mjs only; importing it runs nothing and prints nothing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitTopOf } from '../../templates/gates/hooks.mjs';
import { canon, isUnder, resolveCommand } from '../../templates/gates/lib/proc.mjs';

const BOM = '\uFEFF';

/** The canon top of the git work tree holding cwd (hooks.mjs gitTopOf), or null when no .git is in cwd or above or
 *  git is not found. A git that refuses the repository it found throws SetupError.
 *  @param {string} cwd  @returns {string | null} */
export function gitTop(cwd) {
  if (resolveCommand('git', { trusted: true }) === null) return null;
  const found = gitTopOf(canon(cwd));
  return found === null ? null : canon(found.top);
}

/** Whether p is top or below it once links are followed: a path through a link that leaves top is outside. A
 *  dangling link reads as inside (canon cannot follow it): a writer also judges the destination with lstat, never
 *  writes through a link there, live or dangling, and stops at a dangling link on the way, as place-run.mjs stateOf
 *  does.
 *  @param {string} top  @param {string} p  @returns {boolean} */
export function insideTop(top, p) {
  return isUnder(p, top);
}

/** A UTF-8 text file with a leading BOM removed and each CRLF folded to LF (a lone CR is kept); eol is the style of
 *  its first line break, LF when it has none. Bytes that are not UTF-8 become U+FFFD, so a caller that writes an
 *  edited file back checks isUtf8 on its bytes first.
 *  @param {string} file  @returns {{text: string, bom: boolean, eol: '\n' | '\r\n'}} */
export function readText(file) {
  const raw = readFileSync(file, 'utf8');
  const bom = raw.startsWith(BOM);
  const body = bom ? raw.slice(BOM.length) : raw;
  const lf = body.indexOf('\n');
  const eol = lf > 0 && body[lf - 1] === '\r' ? '\r\n' : '\n';
  return { text: body.replaceAll('\r\n', '\n'), bom, eol };
}

/** Writes text (LF line breaks) as UTF-8, each LF as eol and a BOM first when bom; parent folders are made.
 *  @param {string} file  @param {string} text  @param {{bom?: boolean, eol?: '\n' | '\r\n'}} [style] */
export function writeText(file, text, { bom = false, eol = '\n' } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, (bom ? BOM : '') + text.replace(/\n/g, eol));
}
