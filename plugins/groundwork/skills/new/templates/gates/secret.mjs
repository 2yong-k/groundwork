// Usage: node scripts/secret.mjs sweep <folder>... | fingerprint
// The old secret value comes from a hidden prompt when stdin is a terminal, else from all of stdin (one leading UTF-8
// BOM and one trailing newline dropped: Windows PowerShell 5.1 and cmd's < can add them); never from argv or env, which
// end up in shell history and process listings. Empty, holding a control character (C0 or DEL: an unseen Ctrl-D, Esc
// or arrow key in the prompt), or starting or ending with a blank (a space, NBSP or BOM picked up unseen) is exit 2.
// sweep: walks each folder (a folder argument that is a link is followed, as rg did) without following the links
//   inside it, skipping node_modules dirs but not dot files, .git or binary files, and prints every file that holds
//   the value raw, percent-encoded as Python's quote(safe='') does, in that form with lowercase hex, or as UTF-16LE
//   (Windows PowerShell 5.1 writes it with >); then a summary with the counts, so "searched nothing" is visible.
//   Exit 1 when a file holds the value, else 2 when a file or folder could not be read or an argument is not a
//   folder, else 0.
// fingerprint: prints the first 8 hex characters of the value's sha256.
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SetupError, isMain, slash } from './lib/proc.mjs';

const USAGE = 'usage: node scripts/secret.mjs sweep <folder>... | fingerprint';
const PROMPT = 'secret: type or paste the value, then Enter (nothing is shown): ';
const CHUNK = 1048576;
const UNRESERVED = /^[A-Za-z0-9_.~-]$/;
const ENTER = new Set(['\r', '\n']);
const BACKSPACE = new Set(['\u007f', '\b']);
const CTRL_C = '\u0003';
const isWin = process.platform === 'win32';

// One line as its UTF-8 bytes (this script's bundle has lib/proc only).
const writeLine = (stream, line) => stream.write(Buffer.from(`${line}\n`));

// A raw-mode prompt on stderr that shows nothing: Enter ends it, Backspace removes the last character, Ctrl-C
// gives null. The terminal is back in its normal mode, with a newline on stderr, once it settles.
function promptHidden(input) {
  return new Promise((resolve, reject) => {
    const chars = [];
    const settle = (finish) => {
      input.off('data', onData).off('end', onEnd).off('error', onError);
      input.setRawMode(false);
      input.pause();
      process.stderr.write('\n');
      finish();
    };
    const onData = (text) => {
      for (const ch of text) {
        if (ENTER.has(ch)) {
          settle(() => resolve(chars.join('')));
          return;
        }
        if (ch === CTRL_C) {
          settle(() => resolve(null));
          return;
        }
        if (BACKSPACE.has(ch)) chars.pop();
        else chars.push(ch);
      }
    };
    // A value cut short would sweep for the wrong bytes and find nothing.
    const onEnd = () => settle(() => reject(new SetupError('the input ended before Enter')));
    const onError = (err) => settle(() => reject(err));
    process.stderr.write(PROMPT);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.on('data', onData).on('end', onEnd).on('error', onError);
    input.resume();
  });
}

// The value's bytes, or null when Ctrl-C ended the prompt.
async function readValue() {
  if (process.stdin.isTTY) {
    const typed = await promptHidden(process.stdin);
    return typed === null ? null : Buffer.from(typed);
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const all = Buffer.concat(chunks);
  const begin = all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf ? 3 : 0;
  let end = all.length;
  if (all[end - 1] === 0x0a) end -= all[end - 2] === 0x0d ? 2 : 1; // never into the BOM: it holds no CR or LF
  return all.subarray(begin, end);
}

// A first or last character that is a blank (JS \s on the decoded text, not on bytes: space, NBSP, U+FEFF, the Unicode
// space separators). The BOM stays in the text to be seen.
const edgeBlank = (value) => /^\s|\s$/.test(new TextDecoder('utf-8', { ignoreBOM: true }).decode(value));

// Python's quote(safe=''): every byte but A-Z a-z 0-9 _ . - ~ as %XX with uppercase hex. Byte by byte, it equals
// encodeURIComponent with !'()* escaped too for any UTF-8 value, and stays defined for bytes that are not UTF-8.
function percentEncoded(bytes) {
  let out = '';
  for (const byte of bytes) {
    const ch = String.fromCharCode(byte);
    out += UNRESERVED.test(ch) ? ch : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

// The value as UTF-16LE, or null when its bytes are not UTF-8.
function utf16leOf(value) {
  try {
    return Buffer.from(new TextDecoder('utf-8', { fatal: true }).decode(value), 'utf16le');
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return null;
  }
}

// The raw bytes, the encoded form, its lowercase-hex form and the UTF-16LE form, each kept only when it differs from
// those before.
function needlesOf(value) {
  const upper = percentEncoded(value);
  const lower = upper.replace(/%[0-9A-F]{2}/g, (pair) => pair.toLowerCase());
  const needles = [value];
  for (const form of [Buffer.from(upper), Buffer.from(lower), utf16leOf(value)]) {
    if (form !== null && !needles.some((needle) => needle.equals(form))) needles.push(form);
  }
  return needles;
}

// Whether the open file holds a needle. Each CHUNK-byte read is searched after the last `keep` bytes of the one
// before, so a needle across a chunk edge is found; buf holds keep + CHUNK bytes.
function holdsNeedle(fd, needles, keep, buf) {
  let carried = 0;
  for (;;) {
    const got = readSync(fd, buf, carried, CHUNK, null);
    if (got === 0) return false;
    const window = buf.subarray(0, carried + got);
    if (needles.some((needle) => window.includes(needle))) return true;
    carried = Math.min(keep, window.length);
    buf.copyWithin(0, window.length - carried, window.length);
  }
}

// Only an fs error (a string code) is a fact about the disk; anything else is a bug and propagates.
function codeOf(err) {
  if (typeof err?.code !== 'string') throw err;
  return err.code;
}

// A folder argument: a link given explicitly is followed, as rg did.
function isFolder(arg) {
  try {
    return statSync(arg).isDirectory();
  } catch (err) {
    codeOf(err);
    return false;
  }
}

// A folder argument as shown: '/'-joined, trailing separators dropped (a lone / stays).
function shownRoot(arg) {
  const shown = slash(arg).replace(/\/+$/, '');
  return shown === '' ? '/' : shown;
}

// <shown>/<name>, without doubling the slash of the root /.
const under = (shown, name) => (shown.endsWith('/') ? `${shown}${name}` : `${shown}/${name}`);

const byName = (a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name));

/**
 * What the walk does with a listed entry: 'file' (scan), 'dir' (walk), 'link' (count, not followed) or 'other' (skip:
 * a fifo, socket or device read could block or never end). On win32 a listing types every reparse point as a link
 * (libuv), deduplicated and archived files too, so there lstatOf() decides: a plain file or folder is read, a real
 * link (symlink, junction) and anything else, an lstat error included, stays a link.
 * @param {{isSymbolicLink(): boolean, isFile(): boolean, isDirectory(): boolean}} entry
 * @param {() => {isSymbolicLink(): boolean, isFile(): boolean, isDirectory(): boolean}} lstatOf
 * @param {boolean} win32
 * @returns {'file'|'dir'|'link'|'other'}
 */
export function entryKind(entry, lstatOf, win32) {
  if (!entry.isSymbolicLink()) {
    if (entry.isFile()) return 'file';
    return entry.isDirectory() ? 'dir' : 'other';
  }
  if (!win32) return 'link';
  let info;
  try {
    info = lstatOf();
  } catch (err) {
    codeOf(err);
    return 'link';
  }
  if (info.isSymbolicLink()) return 'link';
  if (info.isFile()) return 'file';
  return info.isDirectory() ? 'dir' : 'link';
}

// Walks the folders in byte order of the names and returns the exit code.
function sweep(folders, needles) {
  const keep = Math.max(...needles.map((needle) => needle.length)) - 1;
  const buf = Buffer.allocUnsafe(keep + CHUNK);
  const count = { scanned: 0, folders: 0, held: 0, unreadable: 0, links: 0, missing: 0 };

  const unreadable = (shown, err) => {
    writeLine(process.stderr, `secret sweep: cannot read ${shown} (${codeOf(err)})`);
    count.unreadable += 1;
  };

  const scanFile = (file, shown) => {
    let fd;
    try {
      fd = openSync(file, 'r');
      const held = holdsNeedle(fd, needles, keep, buf);
      count.scanned += 1;
      if (held) {
        count.held += 1;
        writeLine(process.stdout, shown);
      }
    } catch (err) {
      unreadable(shown, err);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  };

  const walk = (dir, shown) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      unreadable(under(shown, ''), err);
      return;
    }
    for (const entry of entries.sort(byName)) {
      const at = under(shown, entry.name);
      const file = join(dir, entry.name);
      const kind = entryKind(entry, () => lstatSync(file), isWin);
      if (kind === 'link') count.links += 1;
      else if (kind === 'file') scanFile(file, at);
      else if (kind === 'dir' && entry.name !== 'node_modules') walk(file, at);
    }
  };

  for (const arg of folders) {
    if (isFolder(arg)) {
      count.folders += 1;
      walk(arg, shownRoot(arg));
    } else {
      writeLine(process.stderr, `secret sweep: not a folder: ${slash(arg)}`);
      count.missing += 1;
    }
  }
  writeLine(process.stdout, `secret sweep: ${count.scanned} files scanned in ${count.folders} folders; `
    + `${count.held} hold the old value; ${count.unreadable} unreadable; ${count.links} symlinks not followed`);
  if (count.held > 0) return 1;
  return count.unreadable > 0 || count.missing > 0 ? 2 : 0;
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  const [command, ...folders] = argv;
  const known = (command === 'sweep' && folders.length > 0) || (command === 'fingerprint' && folders.length === 0);
  if (!known) {
    writeLine(process.stderr, USAGE);
    return 2;
  }
  const value = await readValue();
  if (value === null) return 130;
  if (value.length === 0) {
    writeLine(process.stderr, 'secret: the value is empty');
    return 2;
  }
  // Nothing is echoed, so a stray Ctrl-D, Esc or arrow key would sweep for bytes no file holds: a false all-clear.
  if (value.some((byte) => byte < 0x20 || byte === 0x7f)) throw new SetupError('the value holds a control character');
  // No real key starts or ends with a blank; one picked up unseen would also sweep for bytes no file holds.
  if (edgeBlank(value)) throw new SetupError('the value starts or ends with a space');
  if (command === 'fingerprint') {
    writeLine(process.stdout, createHash('sha256').update(value).digest('hex').slice(0, 8));
    return 0;
  }
  return sweep(folders, needlesOf(value));
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `secret: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
