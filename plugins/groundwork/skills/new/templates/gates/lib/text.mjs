// Byte-order text for every shipped script, in place of LC_ALL=C.
// The rule: text whose bytes matter is a latin1 string (one char per byte, so code-unit order is byte order
// and a regex sees bytes); [:space:] is SPACE, never \s; never the u or i flags on a byte string; names and
// lists sort by byteCompare. Node stdlib only; importing it runs nothing and prints nothing.
import { readdirSync } from 'node:fs';

// A UTF-16 string (an fs name) as the latin1 string of its UTF-8 bytes.
export function latin1Of(name) {
  return Buffer.from(name).toString('latin1');
}

// A Buffer as a latin1 string.
export function fromBytes(buf) {
  return buf.toString('latin1');
}

// Writes a latin1 string back as its bytes; returns write()'s boolean.
export function writeBytes(stream, s) {
  return stream.write(Buffer.from(s, 'latin1'));
}

// Byte order of two UTF-16 strings (fs names), as LC_ALL=C sorts them.
export function byteCompare(a, b) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

// The lines of a latin1 or UTF-16 string: a first-line BOM dropped, split on LF, no item after a final LF,
// one trailing CR dropped from each item.
export function lines(s) {
  let text = s;
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  else if (text.startsWith('\xEF\xBB\xBF')) text = text.slice(3);
  const items = text.split('\n');
  if (items[items.length - 1] === '') items.pop();
  return items.map((item) => (item.endsWith('\r') ? item.slice(0, -1) : item));
}

// [:space:] of the C locale as a regex source (no flags): never \s, which also matches NBSP, the second byte of a-grave.
export const SPACE = '[ \\t\\n\\v\\f\\r]';

// The fs names in dir (every entry kind), dot names skipped, kept when re matches the name's latin1 bytes,
// in byte order. Returns the names unchanged; a missing dir throws; a global or sticky re throws TypeError (its
// lastIndex would carry from one name to the next and drop names).
export function listNames(dir, re) {
  if (re !== undefined && (re.global || re.sticky)) throw new TypeError('listNames: re must not be global or sticky');
  return readdirSync(dir)
    .filter((name) => !name.startsWith('.') && (re === undefined || re.test(latin1Of(name))))
    .sort(byteCompare);
}
