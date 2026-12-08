// Usage: node scripts/cli-guard.mjs, run by Claude Code as the PreToolUse hook of .claude/settings.json on Bash and
// PowerShell calls, with the hook input as JSON on stdin.
// It applies this project's own Bash deny rules (the Bash(...) entries of permissions.deny in .claude/settings.json
// beside this scripts folder) to every simple command the call would run in another spelling: inside bash -c,
// cmd /c, pwsh -Command or -EncodedCommand, Start-Process, eval or Invoke-Expression (a quoted string in parentheses
// too), in text that a shell, cmd or Invoke-Expression runs from its stdin (a here-document, a here-string, what echo
// or printf prints or a quoted string piped into one that names no command string or script), past env, sudo, xargs,
// timeout and like prefixes, and a program named by a path, in upper case or with an .exe or .cmd suffix. Data is not
// read as commands: quoted strings, comments, case patterns, sh arrays, and here-document bodies, here-strings and
// piped text that nothing runs as code (the $( ) and backticks in those bodies still are). A call whose text names
// CLAUDE_CODE_CHILD_SESSION, or that runs env -i, exec -c or Start-Process -UseNewEnvironment (each starts a program
// without it), is refused too: that variable marks Claude's shell for the account CLI wrapper (scripts/cli.mjs). A
// refusal is the PreToolUse deny JSON on stdout with its reason, which Claude sees.
// It is an accident guard, not a boundary: a script file, a Node one-liner or an edit of the settings gets past it.
// Exit: always 0. Any failure (unreadable input, no settings, a throw) prints nothing, and the deny rules still stand.
// Node stdlib only; importing it runs nothing and prints nothing.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './lib/proc.mjs';

const MAX_DEPTH = 4;

const MARKER_REASON = 'cli-guard: this command touches CLAUDE_CODE_CHILD_SESSION, which marks Claude\'s shell for the '
  + 'account CLI wrapper. Leave it as it is, and when the wrapper says person-only, hand the exact command to the person '
  + 'to run in their own terminal.';
const ruleReason = (body, command) => `cli-guard: the deny rule Bash(${body}) covers \`${command}\`, the command this `
  + 'call would run. Run an account CLI as node scripts/cli.mjs <cli> …, and when the wrapper says person-only, hand '
  + 'the exact command to the person to run in their own terminal. Never re-spell a denied command.';

// --- Tokenising: each dialect's separators (longest first), escape character and quote readers ---
// A quote reader takes the text, the index after the opening quote and the tokeniser state, and returns [the piece,
// the index after it]. A command substitution it meets is queued on st.subs as a nested command string.

/** Text up to the closing quote, literal.  @param {string} close */
const literalUntil = (close) => (text, i) => {
  const end = text.indexOf(close, i);
  return end < 0 ? [text.slice(i), text.length] : [text.slice(i, end), end + 1];
};

/** PowerShell '...': '' is one quote. */
function psSingle(text, i) {
  let out = '';
  for (;;) {
    const [piece, next] = literalUntil("'")(text, i);
    out += piece;
    if (text[next] !== "'") return [out, next];
    out += "'";
    i = next + 1;
  }
}

/** The index of the newline that ends the line at i (text.length if none). */
function lineEnd(text, i) {
  const nl = text.indexOf('\n', i);
  return nl < 0 ? text.length : nl;
}

// sh here-documents: <<WORD or <<-WORD sends the lines after the current one, up to a line that is WORD, to the
// command's stdin. A quoted WORD keeps the body literal; an unquoted one still runs its $( ) and backticks.
const DELIM_END = /[\s;&|()<>]/;

/** One piece of a delimiter word at j: [its text, the index after it, whether it was quoted or escaped]. */
function delimPiece(text, j) {
  const ch = text[j];
  if (ch === "'" || ch === '"') return [...literalUntil(ch)(text, j + 1), true];
  return ch === '\\' ? [text[j + 1] ?? '', j + 2, true] : [ch, j + 1, false];
}

/** The delimiter word at j: [its text with quotes removed, whether any part was quoted, the index after it]. */
function delimWord(text, j) {
  let delim = '';
  let quoted = false;
  while (j < text.length && !DELIM_END.test(text[j])) {
    const [piece, next, quotedPiece] = delimPiece(text, j);
    delim += piece;
    quoted ||= quotedPiece;
    j = next;
  }
  return [delim, quoted, j];
}

/** The here-document operator at i as { delim, quoted, strip, next }, or null (<<< is a here-string). */
function heredocAt(text, i) {
  if (!text.startsWith('<<', i) || text[i + 2] === '<' || text[i - 1] === '<') return null;
  const strip = text[i + 2] === '-';
  let j = i + (strip ? 3 : 2);
  while (text[j] === ' ' || text[j] === '\t') j += 1;
  const [delim, quoted, next] = delimWord(text, j);
  return delim === '' ? null : { delim, quoted, strip, next };
}

/** Adds start to the starts kept in map under key. */
function addStart(map, key, start) {
  const starts = map.get(key);
  if (starts === undefined) map.set(key, [start]);
  else starts.push(start);
}

/** text's line starts by what each line reads past a trailing \r (plain) and past its leading tabs too (tabs), in
 *  order. Built on the first here-document search of a text and kept on lines, so each later search is a lookup. */
function lineStarts(text, lines) {
  if (lines.plain !== undefined) return lines;
  [lines.plain, lines.tabs] = [new Map(), new Map()];
  for (let start = 0, end = 0; start < text.length; start = end + 1) {
    end = lineEnd(text, start);
    const line = text.slice(start, end).replace(/\r$/, '');
    addStart(lines.plain, line, start);
    addStart(lines.tabs, line.replace(/^\t+/, ''), start);
  }
  return lines;
}

/** The first of the ordered starts at or after i, or undefined. */
function firstFrom(starts, i) {
  let [lo, hi] = [0, starts.length];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    [lo, hi] = starts[mid] < i ? [mid + 1, hi] : [lo, mid];
  }
  return starts[lo];
}

/** One here-document whose lines start at i: [the index where its delimiter line starts, the index after that line],
 *  or null when no line closes it (then the text is read as commands). A line closes it when it is the delimiter,
 *  past a trailing \r and, for <<-, leading tabs; lines is the text's line index (see lineStarts). */
function readBody(text, i, doc, lines) {
  const index = lineStarts(text, lines);
  const start = firstFrom((doc.strip ? index.tabs : index.plain).get(doc.delim) ?? [], i);
  return start === undefined ? null : [start, Math.min(lineEnd(text, start) + 1, text.length)];
}

/** The here-documents pending at a newline whose next line starts at i, each with its body's span (from, to), and
 *  the index after them. */
function readBodies(text, i, docs, lines) {
  const bodies = [];
  for (const doc of docs) {
    const end = readBody(text, i, doc, lines);
    if (end === null) break;
    bodies.push({ ...doc, from: i, to: end[0] });
    i = end[1];
  }
  return { bodies, next: i };
}

/** Inside sh $( ... ): a here-document operator at i is noted on docs, and a newline with docs pending steps over
 *  their bodies. The index after either, or -1. */
function heredocSkip(text, i, docs, lines) {
  if (text[i] === '\n' && docs.length > 0) return readBodies(text, i + 1, docs.splice(0), lines).next;
  const doc = heredocAt(text, i);
  if (doc === null) return -1;
  docs.push(doc);
  return doc.next;
}

/** Inside $( ... ): the index after what starts at i, a here-document operator or bodies (sh), a # comment that
 *  starts a word, a quoted or escaped piece, or one character. */
function parenStep(text, i, q, docs, lines) {
  const doc = q.dialect === 'sh' ? heredocSkip(text, i, docs, lines) : -1;
  if (doc >= 0) return doc;
  if (text[i] === '#' && DELIM_END.test(text[i - 1] ?? ' ')) return lineEnd(text, i);
  const skip = q.skip.get(text[i]);
  return skip === undefined ? i + 1 : skip(text, i, lines);
}

/** The index of the ) that closes a $( whose text starts at i, past quotes, escapes, comments and here-document
 *  bodies; limit (the end of the text unless given) if none comes before it. lines: see readBody. */
function closeParen(text, i, q, lines = {}, limit = text.length) {
  let depth = 1;
  const docs = [];
  while (i < limit) {
    if (text[i] === ')' && (depth -= 1) === 0) return i;
    if (text[i] === '(') depth += 1;
    i = parenStep(text, i, q, docs, lines);
  }
  return limit;
}

/** The index of the backtick that closes one whose text starts at i, past escapes (text.length if none). */
function closeBacktick(text, i) {
  while (i < text.length && text[i] !== '`') i += text[i] === '\\' ? 2 : 1;
  return Math.min(i, text.length);
}

/** $( ... ) at i: its text runs as a command string in the quote's dialect. */
function parenSub(text, i, q, st) {
  const end = closeParen(text, i + 2, q, st.lines);
  st.subs.push({ text: text.slice(i + 2, end), dialect: q.dialect });
  return [text.slice(i, end + 1), end + 1];
}

/** sh `...` at i: its text, with \ before $ ` \ and " removed, runs as an sh command string. */
function backtickSub(text, i, q, st) {
  const end = closeBacktick(text, i + 1);
  st.subs.push({ text: text.slice(i + 1, end).replace(/\\([$`\\"])/g, '$1'), dialect: 'sh' });
  return [text.slice(i, end + 1), end + 1];
}

/** One part of a double-quoted string at i: a command substitution, an escape or one plain character. */
function doublePart(text, i, q, st) {
  const sub = q.subs.find(([open]) => text.startsWith(open, i));
  if (sub !== undefined) return sub[1](text, i, q, st);
  if (text[i] === q.esc && q.escapes(text[i + 1])) return [text[i + 1], i + 2];
  return [text[i], i + 1];
}

/** "...": escapes and command substitutions as the dialect's q reads them. */
const double = (q) => (text, i, st) => {
  let out = '';
  while (i < text.length && text[i] !== '"') {
    const [piece, next] = doublePart(text, i, q, st);
    out += piece;
    i = next;
  }
  return [out, i + 1];
};

// Inside $( ... ): what to step over whole while looking for its ), so a ) in quotes or escaped does not close it.
// Each takes the text, the index of what it steps over and the text's line index (see readBody).
const skipEscape = (text, i) => i + 2;
const skipSingle = (text, i) => literalUntil("'")(text, i + 1)[1];
const skipDouble = (q) => (text, i, lines) => double(q)(text, i + 1, { subs: [], lines })[1];

// sh "...": a backslash escapes " \ $ and ` only; $( ) and backticks run. PowerShell "...": a backtick escapes the next
// character; $( ) runs.
const SH_DQ = { dialect: 'sh', esc: '\\', escapes: (c) => c !== undefined && '"\\$`'.includes(c),
  subs: [['$(', parenSub], ['`', backtickSub]] };
SH_DQ.skip = new Map([['\\', skipEscape], ["'", skipSingle], ['"', skipDouble(SH_DQ)],
  ['`', (text, i) => closeBacktick(text, i + 1) + 1]]);
const PS_DQ = { dialect: 'ps', esc: '`', escapes: (c) => c !== undefined, subs: [['$(', parenSub]] };
PS_DQ.skip = new Map([['`', skipEscape], ["'", skipSingle], ['"', skipDouble(PS_DQ)]]);
// An unquoted sh span (an array literal's words, a case pattern): '...' is literal, "..." reads as above, a # that
// starts a word comments out the rest of the line, and $( ) and backticks run.
const SH_WORDS = { ...SH_DQ, escapes: (c) => c !== undefined, subs: [...SH_DQ.subs,
  ["'", (text, i) => ['', skipSingle(text, i)]], ['"', (text, i, q, st) => double(SH_DQ)(text, i + 1, st)],
  ['#', (text, i) => ['', DELIM_END.test(text[i - 1] ?? ' ') ? lineEnd(text, i) : i + 1]]] };

const append = (st, piece) => {
  st.word = (st.word ?? '') + piece;
};
const endWord = (st) => {
  if (st.word !== null) st.words.push(st.word);
  st.word = null;
};

// --- Pipelines: the text on a command's stdin, for a program that runs it as code ---

// A command's stdin stream: the texts it adds (a here-document or here-string, what it prints) and the streams that
// flow into it (the stage before it, or what a group's commands hand on).
const stream = (up) => ({ texts: [], ups: up === null ? [] : [up] });

// A printf format that only prints its arguments: %s, %b, blanks and \n.
const PRINTF_PLAIN = /^(?:%[sb]|[ \t]|\\n)+$/;

/** What printf prints, past a leading --: with a format of PRINTF_PLAIN, its arguments joined by blanks and then one
 *  per line (the format may hold a \n per argument or none); else every word. printf's \n is a newline. */
function printfText(words) {
  const w = words[0] === '--' ? words.slice(1) : words;
  const args = w.length > 1 && PRINTF_PLAIN.test(w[0]) ? w.slice(1) : null;
  const text = args === null ? w.join(' ') : `${args.join(' ')}\n${args.join('\n')}`;
  return text.replaceAll('\\n', '\n');
}

// sh programs that print their words, so that piped into a shell they run as code.
const PRINTS = new Map([['echo', (w) => w.slice(dropOptions(w, 0, NO_VALUES)).join(' ')], ['printf', printfText]]);
// Builtins that run the program they name: command (not with -v or -V, see stripCommand) and builtin.
const PRINT_PREFIXES = new Set(['command', 'builtin']);

/** sh: the text a command adds to its stream, its here-string or what echo or printf prints (past command and
 *  builtin), or null. */
function stdinText(words, dialect) {
  if (dialect !== 'sh') return null;
  const k = words.indexOf('<<<');
  if (k >= 0) return words[k + 1] ?? '';
  let i = 0;
  while (i < words.length && PRINT_PREFIXES.has(programOf(words[i]))) {
    i = PREFIXES.get(programOf(words[i])).strip(words, i + 1);
  }
  const print = PRINTS.get(programOf(words[i] ?? ''));
  return print === undefined ? null : print(words.slice(i + 1));
}

// What a separator does to stdin. st.in is the stream the next command reads, st.out the current command's stream, and
// st.groups the open groups, each with its input and the stream that gathers what its commands hand on.
/** A pipe: the next command reads this one's stream. */
function pipeTo(st) {
  st.in = st.out;
  st.out = stream(st.in);
}
/** ( $( { open a group: its commands read the stream the command before it read. */
function openGroup(st) {
  st.groups.push({ in: st.in, out: stream(null) });
  st.out = stream(st.in);
}
/** ; && || & a newline or the end: the next command reads its group's input (nothing outside a group), and the
 *  group's stream gathers this one's. */
function endPipeline(st) {
  const group = st.groups.at(-1);
  group?.out.ups.push(st.out);
  st.in = group === undefined ? null : group.in;
  st.out = stream(st.in);
}
/** ) } close a group: it hands on what its commands did, like one command (an unmatched one ends the pipeline). */
function closeGroup(st) {
  const group = st.groups.pop();
  if (group === undefined) return endPipeline(st);
  group.out.ups.push(st.out);
  [st.in, st.out] = [group.in, group.out];
}
/** A backtick opens a group as $( does, or closes the one the last backtick opened. */
function backtick(st) {
  st.tick = !st.tick;
  (st.tick ? openGroup : closeGroup)(st);
}
const SEP_STDIN = new Map([['|', pipeTo], ['|&', pipeTo], ['`', backtick], ['(', openGroup], ['$(', openGroup],
  ['{', openGroup], [')', closeGroup], ['}', closeGroup]]);

/** Moves st's streams past the separator sep (see SEP_STDIN; the others end the pipeline). A newline with no command
 *  before it, right after a pipe, changes nothing (a | ⏎ b). */
function nextStage(st, sep, ran) {
  if (sep === '\n' && !ran && st.piped) return;
  st.piped = sep === '|' || sep === '|&';
  (SEP_STDIN.get(sep) ?? endPipeline)(st);
}

/** Ends the command at st before the separator sep (none at the end of the text). Its words join st.commands with
 *  their stdin stream, unless it is a PowerShell expression statement (a quoted string first, or right after
 *  `$x =`), which runs nothing. What it adds to its stream (an expression's text, a here-string, what echo or printf
 *  prints) goes on st.out. */
const endCommand = (st, sep = '') => {
  endWord(st);
  const { words } = st;
  const expression = st.lead && st.dialect === 'ps';
  if (words.length > 0) {
    const fed = expression ? words.join(' ') : stdinText(words, st.dialect);
    if (fed !== null) st.out.texts.push(fed);
    if (!expression) st.commands.push(Object.assign(words, { stdin: st.out }));
  }
  nextStage(st, sep, words.length > 0);
  st.words = [];
  st.lead = false;
  st.assigned = 0;
};

// PowerShell assignment operators (about_Assignment_Operators) and the target before one ($x, $env:X, [type]$x).
const PS_ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '??=']);
const PS_TARGET = /^(?:\[[^\]]*\])*\$/;
/** The index past the PowerShell assignments' targets and operators at the start of words ($a = $b = ...), or 0. */
function psAssignEnd(words) {
  let i = 0;
  while (PS_ASSIGN.has(words[i + 1]) && PS_TARGET.test(words[i])) i += 2;
  return i;
}
/** Whether a quoted string at st.i starts a PowerShell expression statement: it is the first word, or the first after
 *  assignments ($x = 'text', $a = $b = 'text'; st.assigned counts their words, see psAssign). */
const startsExpression = (st) => st.word === null && st.words.length === st.assigned;

const BLANK = new Set([' ', '\t', '\r']);

/** The $( ) (and in sh the backticks) of text[from, to) as q reads it, queued on st.subs: an unquoted here-document
 *  body (SH_DQ), a PowerShell @"..."@ body (PS_DQ), an sh array literal or case pattern (SH_WORDS). */
function scanSubs(text, from, to, q, st) {
  for (let i = from; i < to;) i = doublePart(text, i, q, st)[1];
}

// Dialect readers, tried before the plain tokenising step: each returns whether it took the text at st.i.

/** sh: a here-document operator; its body is read at the end of the line. */
function heredocOp(text, st) {
  const doc = heredocAt(text, st.i);
  if (doc === null) return false;
  endWord(st);
  st.docs.push({ ...doc, stream: st.out });
  st.i = doc.next;
  return true;
}

/** sh: the newline after here-document operators. Each body goes on the stream of the command that names it (so it
 *  and the later stages of its pipeline read it), and an unquoted body's $( ) and backticks are queued. */
function heredocBodies(text, st) {
  if (text[st.i] !== '\n' || st.docs.length === 0) return false;
  endCommand(st, '\n');
  const { bodies, next } = readBodies(text, st.i + 1, st.docs.splice(0), st.lines);
  for (const b of bodies) b.stream.texts.push(text.slice(b.from, b.to));
  for (const b of bodies) if (!b.quoted) scanSubs(text, b.from, b.to, SH_DQ, st);
  st.i = next;
  return true;
}

/** sh: a here-string <<< WORD; the word is the command's stdin (see stdinText). */
function hereString(text, st) {
  if (!text.startsWith('<<<', st.i)) return false;
  endWord(st);
  st.words.push('<<<');
  st.i += 3;
  return true;
}

// sh redirections that hold an & (2>&1, <&3, &>file, &>>file).
const REDIRECT_AMP = /[<>]&|&>/y;

/** sh: the & of a redirection stays in the word, so it does not end the command as the & separator does. */
function redirectAmp(text, st) {
  REDIRECT_AMP.lastIndex = st.i;
  if (!REDIRECT_AMP.test(text)) return false;
  append(st, text.slice(st.i, st.i + 2));
  st.i += 2;
  return true;
}

/** sh and PowerShell: a # that starts a word comments out the rest of the line. */
function comment(text, st) {
  if (text[st.i] !== '#' || st.word !== null) return false;
  st.i = lineEnd(text, st.i);
  return true;
}

/** PowerShell: a block comment <# ... #> that starts a word, up to the first #> (the end of the text if none). */
function blockComment(text, st) {
  if (st.word !== null || !text.startsWith('<#', st.i)) return false;
  const end = text.indexOf('#>', st.i + 2);
  st.i = end < 0 ? text.length : end + 2;
  return true;
}

// PowerShell here-strings (about_Quoting_Rules): @' or @" ends its line, and the line after the body starts with '@
// or "@.
const HERE_OPEN = /@(['"])[ \t]*\r?\n/y;

/** The PowerShell here-string at st.i as { quote, from (where its body starts), close (the newline before its
 *  closer) }, or null. st.hereMiss keeps the closers found missing, so a run of unclosed ones costs one pass. */
function hereStringAt(text, st) {
  HERE_OPEN.lastIndex = st.i;
  const m = st.word === null ? HERE_OPEN.exec(text) : null;
  if (m === null || st.hereMiss.has(m[1])) return null;
  const from = HERE_OPEN.lastIndex;
  const close = text.indexOf(`\n${m[1]}@`, from - 1);
  if (close < 0) st.hereMiss.add(m[1]);
  return close < 0 ? null : { quote: m[1], from, close };
}

/** PowerShell: a here-string is one piece of the word (first in a statement, it makes an expression). @'...'@ is
 *  literal and @"..."@ runs only its $( ); one with no closing line is read as before. */
function psHereString(text, st) {
  const at = hereStringAt(text, st);
  if (at === null) return false;
  st.lead ||= startsExpression(st);
  if (at.quote === '"') scanSubs(text, at.from, at.close, PS_DQ, st);
  append(st, text.slice(at.from, at.close).replace(/\r$/, ''));
  st.i = at.close + 3;
  return true;
}

/** The end of the line at i, kept on st: the tokeniser asks at rising indexes, so a long line is searched once. */
function lineEndAt(text, i, st) {
  if (st.eol < i) st.eol = lineEnd(text, i);
  return st.eol;
}

/** The ) that closes text from i before limit (see closeParen), or -1. An array's search runs to the end of the
 *  text, a case pattern's to the end of its line. st.missed[kind] is the limit of a search of that kind that found
 *  none, so a later one with the same limit fails at once and a run of unclosed openers costs one pass. */
function closer(text, i, st, kind) {
  const limit = kind === 'pattern' ? lineEndAt(text, i, st) : text.length;
  const end = st.missed[kind] === limit ? limit : closeParen(text, i, SH_DQ, st.lines, limit);
  if (end >= limit) st.missed[kind] = limit;
  return end < limit ? end : -1;
}

/** sh: NAME=( ... ) is an array literal, one assignment word; only its $( ) and backticks run. */
function arrayLiteral(text, st) {
  if (text[st.i] !== '(' || !/^[A-Za-z_][A-Za-z0-9_]*\+?=$/.test(st.word ?? '')) return false;
  const end = closer(text, st.i + 1, st, 'array');
  if (end < 0) return false;
  scanSubs(text, st.i + 1, end, SH_WORDS, st);
  append(st, text.slice(st.i, end + 1));
  st.i = end + 1;
  return true;
}

// sh reserved words that a command can follow at a command position.
const RESERVED = ['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{'];

/** sh: the `in` of `case WORD in`; the patterns that follow are not commands. */
function caseIn(text, st) {
  const n = st.words.length;
  if (st.word !== 'in' || !(BLANK.has(text[st.i]) || text[st.i] === '\n') || st.words[n - 2] !== 'case') return false;
  if (!st.words.slice(0, n - 2).every((w) => RESERVED.includes(w))) return false;
  endCommand(st);
  st.kase += 1;
  st.pattern = true;
  st.i += 1;
  return true;
}

/** sh: ;; ;& or ;;& inside a case ends a branch; a pattern follows. */
function caseSep(text, st) {
  const sep = st.kase > 0 ? [';;&', ';;', ';&'].find((s) => text.startsWith(s, st.i)) : undefined;
  if (sep === undefined) return false;
  endCommand(st);
  st.pattern = true;
  st.i += sep.length;
  return true;
}

const esacAt = (text, i) => text.startsWith('esac', i) && DELIM_END.test(text[i + 4] ?? ' ');

/** sh: a case pattern up to its ) on the same line, stepped over (its $( ) and backticks still run); esac ends the
 *  case. A comment line between branches is read by comment, first. */
function casePattern(text, st) {
  const ch = text[st.i];
  if (!st.pattern || BLANK.has(ch) || ch === '\n') return false;
  st.pattern = false;
  if (esacAt(text, st.i)) {
    st.kase -= 1;
    return false;
  }
  const end = closer(text, ch === '(' ? st.i + 1 : st.i, st, 'pattern');
  if (end < 0) return false;
  scanSubs(text, st.i, end, SH_WORDS, st);
  st.i = end + 1;
  return true;
}

// Start-Process and its aliases.
const START_PROCESS = new Set(['start-process', 'saps', 'start']);

// An assignment operator where it is tried.
const PS_ASSIGN_OP = /(?:[+\-*/%]|\?\?)?=/y;

/** Whether the word before st.i (the one being read, else the last) is an assignment target: a variable right after
 *  the statement's run of assignments (st.assigned words). */
function assignTarget(st) {
  const at = st.word === null ? st.words.length - 1 : st.words.length;
  return at === st.assigned && PS_TARGET.test(st.word ?? st.words[at] ?? '');
}

/** PowerShell: an assignment operator after a target is a word of its own, as PowerShell ends the variable there, so
 *  $t=gh, $t =gh and $a=$b=gh read as $t = gh and $a = $b = gh; st.assigned then counts the target and operator. */
function psAssign(text, st) {
  PS_ASSIGN_OP.lastIndex = st.i;
  const op = PS_ASSIGN_OP.exec(text)?.[0];
  if (op === undefined || !assignTarget(st)) return false;
  endWord(st);
  st.words.push(op);
  st.assigned = st.words.length;
  st.i += op.length;
  return true;
}

/** PowerShell: an array @( ... ) or ( ... ) among Start-Process's words is part of the current word, so its commas
 *  split the arguments (see startC), and its text runs as a nested command string too. */
function startArray(text, st) {
  const open = text.startsWith('@(', st.i) ? st.i + 1 : st.i;
  if (text[open] !== '(' || st.words.length === 0 || !START_PROCESS.has(programOf(st.words[0]))) return false;
  const end = closeParen(text, open + 1, PS_DQ, st.lines);
  st.subs.push({ text: text.slice(open + 1, end), dialect: 'ps' });
  append(st, text.slice(open + 1, end));
  st.i = end + 1;
  return true;
}

// PowerShell programs that run a string as code. A ( that holds one quoted string is read as that string, a word of
// its own, right after the program's name or after the word its test (lower case) takes: -Command for iex and
// Invoke-Expression, -Command or a start of it for pwsh and powershell.
const STRING_PARAM = new Map([['iex', (w) => w === '-command'], ['invoke-expression', (w) => w === '-command'],
  ['pwsh', (w) => isPsCommand(w)], ['powershell', (w) => isPsCommand(w)]]);

/** The one quoted string, alone between blanks and line breaks, in the ( at st.i: { value, next (the index after its
 *  ) ), subs (the $( ) of a "..." string) }, or null. Read up to its closing quote only, so a ( that holds more costs
 *  one pass. */
function parenString(text, st) {
  let i = st.i + 1;
  while (BLANK.has(text[i]) || text[i] === '\n') i += 1;
  const quote = DIALECTS.ps.quotes.get(text[i]);
  if (quote === undefined) return null;
  const read = { subs: [], lines: st.lines };
  const [value, end] = quote(text, i + 1, read);
  let j = end;
  while (BLANK.has(text[j]) || text[j] === '\n') j += 1;
  return text[j] === ')' ? { value, next: j + 1, subs: read.subs } : null;
}

/** PowerShell: iex ('...'), Invoke-Expression ("...") and pwsh -Command ('...') hand the one quoted string in the ( to
 *  the program as a word of its own (see STRING_PARAM); a ( that holds anything else is read as before. */
function stringParen(text, st) {
  if (text[st.i] !== '(') return false;
  const lastAt = st.word === null ? st.words.length - 1 : st.words.length;
  if (lastAt < st.assigned) return false;
  const at = st.assigned + (lastAt > st.assigned && st.words[st.assigned] === '&' ? 1 : 0);
  const first = lastAt === at ? (st.word ?? st.words[lastAt]) : st.words[at];
  const takes = STRING_PARAM.get(programOf(first));
  const last = (st.word ?? st.words[lastAt]).toLowerCase();
  if (takes === undefined || (lastAt > at && !takes(last))) return false;
  const found = parenString(text, st);
  if (found === null) return false;
  for (const sub of found.subs) st.subs.push(sub);
  endWord(st);
  st.words.push(found.value);
  st.i = found.next;
  return true;
}

const DIALECTS = {
  sh: { seps: ['$(', '&&', '||', '|&', ';', '|', '&', '\n', '(', ')', '`'], esc: '\\',
    quotes: new Map([["'", literalUntil("'")], ['"', double(SH_DQ)]]),
    readers: [heredocBodies, comment, casePattern, caseSep, hereString, heredocOp, arrayLiteral, caseIn,
      redirectAmp] },
  ps: { seps: ['$(', '&&', '||', ';', '|', '\n', '(', ')', '{', '}'], esc: '`',
    quotes: new Map([["'", psSingle], ['"', double(PS_DQ)]]),
    readers: [blockComment, psHereString, comment, startArray, stringParen, psAssign] },
  cmd: { seps: ['&&', '||', '&', '|', '\n', '(', ')'], esc: '^', quotes: new Map([['"', literalUntil('"')]]),
    readers: [] },
};

/** The escape character at st.i: the next character is literal, and an escaped newline continues the line. */
function escaped(text, st) {
  const next = text[st.i + 1];
  if (next !== undefined && next !== '\n') append(st, next);
  st.i += 2;
}

/** One step of the tokeniser at st.i: a separator, a blank, an escape, a quoted piece or one plain character. */
function step(text, d, st) {
  const ch = text[st.i];
  const sep = d.seps.find((s) => text.startsWith(s, st.i));
  const quote = d.quotes.get(ch);
  if (sep !== undefined) {
    endCommand(st, sep);
    st.i += sep.length;
  } else if (BLANK.has(ch)) {
    endWord(st);
    st.i += 1;
  } else if (ch === d.esc) {
    escaped(text, st);
  } else if (quote !== undefined) {
    st.lead ||= startsExpression(st);
    const [piece, next] = quote(text, st.i + 1, st);
    append(st, piece);
    st.i = next;
  } else {
    append(st, ch);
    st.i += 1;
  }
}

/** The simple commands of text as word lists, quotes removed, each with its stdin stream (see endCommand); a
 *  command substitution inside double quotes is queued on subs.  @returns {string[][]} */
function tokenize(text, dialect, subs) {
  const d = DIALECTS[dialect];
  const st = { commands: [], words: [], word: null, i: 0, subs, dialect, lead: false, docs: [], kase: 0,
    pattern: false, missed: {}, lines: {}, hereMiss: new Set(), eol: -1, in: null, out: stream(null), groups: [],
    piped: false, tick: false, assigned: 0 };
  while (st.i < text.length) {
    if (!d.readers.some((read) => read(text, st))) step(text, d, st);
  }
  endCommand(st);
  return st.commands;
}

// --- Prefixes: programs that run the rest of their words as a command ---

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** The index past the NAME=value words from i. */
function dropAssigns(words, i = 0) {
  while (i < words.length && ASSIGN.test(words[i])) i += 1;
  return i;
}

/** The index past the options from i: one in values takes the next word too, and -- ends them. */
function dropOptions(words, i, values) {
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '--') return i + 1;
    i += values.has(words[i]) ? 2 : 1;
  }
  return i;
}

// A prefix's strip takes the words and the index after the prefix word, and returns the index of the next program
// word, so a long run of prefixes costs one pass.
const at = (words, i) => i;
const options = (list, then = at, dialect = undefined) => {
  const values = new Set(list.split(' ').filter((o) => o !== ''));
  return { dialect, strip: (words, i) => then(words, dropOptions(words, i, values)) };
};

const ENV_VALUES = new Set(['-u', '--unset']);
const ENV_MARKER = new Set(['-i', '-', '--ignore-environment']);
const ENV_SPLIT = /^(?:-S|--split-string=?)([\s\S]*)$/;

/** env -S / --split-string: the command string with the words after it, or null. */
function splitString(words, i) {
  const m = ENV_SPLIT.exec(words[i]);
  if (m === null) return null;
  const attached = m[1] !== '';
  return [attached ? m[1] : (words[i + 1] ?? ''), ...words.slice(attached ? i + 1 : i + 2)].join(' ');
}

/** env's options and NAME=value words stepped over; -i and its spellings set the marker, -S queues its string. */
function stripEnv(words, i, ctx) {
  for (; i < words.length && words[i].startsWith('-'); i += ENV_VALUES.has(words[i]) ? 2 : 1) {
    if (words[i] === '--') return dropAssigns(words, i + 1);
    if (ENV_MARKER.has(words[i])) ctx.out.marker = true;
    const split = splitString(words, i);
    if (split !== null) {
      ctx.nested.push({ text: split, dialect: 'sh' });
      return words.length;
    }
  }
  return dropAssigns(words, i);
}

const COMMAND_QUERY = new Set(['-v', '-V']);
const NO_VALUES = new Set();
/** command's options stepped over; with -v or -V among them it only says what a name is and runs nothing. */
function stripCommand(words, i) {
  const next = dropOptions(words, i, NO_VALUES);
  return words.slice(i, next).some((w) => COMMAND_QUERY.has(w)) ? words.length : next;
}

// exec's options (bash and zsh: exec [-cl] [-a name]): -a takes the next word, alone or at the end of a cluster; -c,
// alone or before any a in a cluster, runs the program with an empty environment.
const EXEC_VALUE = /^-[cl]*a$/;
const EXEC_CLEAR = /^-[cl]*c/;
/** exec's options stepped over; -c sets the marker, as env -i does. */
function stripExec(words, i, ctx) {
  for (; i < words.length && words[i].startsWith('-'); i += EXEC_VALUE.test(words[i]) ? 2 : 1) {
    if (words[i] === '--') return i + 1;
    if (EXEC_CLEAR.test(words[i])) ctx.out.marker = true;
  }
  return i;
}

const SUDO = options('-u -g -C -D -h -p -r -t -U');
const PREFIXES = new Map([
  ...RESERVED.map((word) => [word, { dialect: 'sh', strip: at }]),
  ['env', { dialect: undefined, strip: stripEnv }],
  ['sudo', SUDO],
  ['doas', SUDO],
  ['exec', { dialect: undefined, strip: stripExec }],
  ['command', { dialect: undefined, strip: stripCommand }],
  ['builtin', options('')],
  ['nohup', options('')],
  ['time', options('')],
  ['noglob', options('')],
  ['nice', options('-n')],
  ['timeout', options('-s -k', (words, i) => i + 1)],
  ['stdbuf', options('-i -o -e')],
  ['xargs', { ...options('-I -n -P -L -d -E -s -a'), stdin: false }],
  ['cross-env', { dialect: undefined, strip: dropAssigns }],
  ['call', options('', at, 'cmd')],
  ['&', options('', at, 'ps')],
]);

/** The program a word names: its last path part, lower case, with no .exe .cmd .bat .ps1 or .com suffix. */
function programOf(word) {
  return word.split(/[/\\]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat|ps1|com)$/, '');
}

function prefixOf(words, i, dialect) {
  const p = i < words.length ? PREFIXES.get(programOf(words[i])) : undefined;
  return p !== undefined && (p.dialect === undefined || p.dialect === dialect) ? p : null;
}

// The words before a command that assign: sh NAME=value words, PowerShell's $x = (its right side runs).
const ASSIGNS = { sh: dropAssigns, ps: psAssignEnd, cmd: () => 0 };

/** words with leading assignments and every prefix program with its options dropped, as rest; stdin is false when a
 *  prefix (xargs) runs the program with a stdin other than the command's. */
function stripPrefixes(words, dialect, ctx) {
  let i = ASSIGNS[dialect](words);
  let stdin = true;
  for (let p = prefixOf(words, i, dialect); p !== null; p = prefixOf(words, i, dialect)) {
    i = p.strip(words, i + 1, ctx);
    stdin &&= p.stdin !== false;
  }
  return { rest: words.slice(i), stdin };
}

// --- Nested command strings: programs that run a string as code in a dialect ---

const SH_C = /^-[A-Za-z]*c[A-Za-z]*$/;
const shellC = (args) => {
  const i = args.findIndex((w) => SH_C.test(w) || w === '--command');
  const j = args[i + 1] === '--' ? i + 2 : i + 1;
  return i >= 0 && j < args.length ? { text: args[j], dialect: 'sh' } : null;
};
// cmd /c, and //c as Git Bash spells it so its path conversion leaves it alone. One word after it is the command
// line as is (cmd drops its outer quotes). Several words get back the quotes the calling shell removed from a word
// with a blank, the only words PowerShell (about_Parsing: Legacy passing to cmd.exe) and Git Bash quote, so a quoted
// & with blanks stays text and a quoted && alone does not; an empty word is "". PowerShell's stop-parsing token --%
// among them is dropped.
const CMD_C = /^\/\/?[ckr]$/i;
const cmdQuote = (w) => (/\s/.test(w) || w === '' ? `"${w}"` : w);
const cmdC = (args) => {
  const i = args.findIndex((w) => CMD_C.test(w));
  if (i < 0) return null;
  const rest = args.slice(i + 1).filter((w) => w !== '--%');
  return { text: rest.length === 1 ? rest[0] : rest.map(cmdQuote).join(' '), dialect: 'cmd' };
};

const isPsCommand = (w) => w === '-cwa' || w === '-commandwithargs' || (w.length >= 2 && '-command'.startsWith(w));
const isPsEncoded = (w) => w === '-ec' || (w.length >= 2 && '-encodedcommand'.startsWith(w));
/** A pwsh option word as [its name in lower case, the value attached after a colon or null]. */
function psOption(word) {
  const colon = word.indexOf(':');
  return colon < 0 ? [word.toLowerCase(), null] : [word.slice(0, colon).toLowerCase(), word.slice(colon + 1)];
}
/** The words from args[i + 1], after value when one is attached. */
const valueAndRest = (value, args, i) => (value === null ? args.slice(i + 1) : [value, ...args.slice(i + 1)]);
/** pwsh and powershell: the command string of -Command (and its spellings) or -EncodedCommand, its value given as the
 *  next word or attached (-Command:"..."), or null. */
function pwshC(args) {
  for (let i = 0; i < args.length; i += 1) {
    const [name, value] = psOption(args[i]);
    if (isPsCommand(name)) return { text: valueAndRest(value, args, i).join(' '), dialect: 'ps' };
    if (isPsEncoded(name)) {
      return { text: Buffer.from(valueAndRest(value, args, i)[0] ?? '', 'base64').toString('utf16le'), dialect: 'ps' };
    }
  }
  return null;
}

// pwsh and Windows PowerShell options that take a value (any start of the name from two characters, or the alias),
// and -File.
const PS_VALUES = ['-executionpolicy', '-ep', '-windowstyle', '-version', '-inputformat', '-if', '-outputformat', '-of',
  '-configurationname', '-psconsolefile', '-configurationfile', '-custompipename', '-settingsfile', '-workingdirectory',
  '-wd'];
const isPsValue = (w) => w.length >= 2 && PS_VALUES.some((o) => o.startsWith(w));
const isPsFile = (w) => w.length >= 2 && '-file'.startsWith(w);
/** Windows PowerShell with no -Command or -EncodedCommand: its first word past the options starts the command, as
 *  its first positional parameter is -Command (pwsh's is -File: differences-from-windows-powershell); -File runs a
 *  script, so null. */
function powershellC(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    const w = args[i].toLowerCase();
    if (isPsFile(w)) return null;
    i += isPsValue(w) ? 2 : 1;
  }
  return i < args.length ? { text: args.slice(i).join(' '), dialect: 'ps' } : null;
}

const joined = (dialect, drop = () => false) => (args) => {
  const kept = args.filter((w) => !drop(w.toLowerCase()));
  return kept.length > 0 ? { text: kept.join(' '), dialect } : null;
};

// Start-Process parameters by kind (the name or alias, else a unique start of one, as PowerShell binds it; -Name:value
// attaches its value), with the common parameters and their aliases (about_CommonParameters), and cmd start's
// switches.
const START_PARAMS = new Map([
  ...['-nonewwindow', '-wait', '-passthru', '-usenewenvironment', '-loaduserprofile', '-verbose', '-vb', '-debug',
    '-db'].map((n) => [n, 'switch']),
  ...['-windowstyle', '-verb', '-workingdirectory', '-redirectstandardinput', '-redirectstandardoutput',
    '-redirectstandarderror', '-credential', '-environment', '-erroraction', '-ea', '-warningaction', '-wa',
    '-informationaction', '-infa', '-errorvariable', '-ev', '-warningvariable', '-wv', '-informationvariable', '-iv',
    '-outvariable', '-ov', '-outbuffer', '-ob', '-pipelinevariable', '-pv', '-progressaction', '-proga',
  ].map((n) => [n, 'value']),
  ['-filepath', 'file'], ['-argumentlist', 'args'], ['-args', 'args']]);
const CMD_START = new Map([['/b', 'switch'], ['/min', 'switch'], ['/max', 'switch'], ['/wait', 'switch'],
  ['/d', 'value']]);

/** A Start-Process parameter word as { kind, name, value } (name: the one parameter it binds, null when it starts
 *  several of one kind; value: attached after :, or null), or null for other words. */
function startParam(word) {
  const cmdKind = CMD_START.get(word.toLowerCase());
  if (cmdKind !== undefined) return { kind: cmdKind, name: null, value: null };
  const m = /^(-[A-Za-z]+)(?::([\s\S]*))?$/.exec(word);
  const name = m?.[1].toLowerCase();
  const names = START_PARAMS.has(name) ? [name] : [...START_PARAMS.keys()].filter((n) => name !== undefined
    && n.startsWith(name));
  const kinds = new Set(names.map((n) => START_PARAMS.get(n)));
  return kinds.size === 1 ? { kind: [...kinds][0], name: names.length === 1 ? names[0] : null, value: m[2] ?? null }
    : null;
}

/** A parameter value from args[i]: [the value, the index of its last word]. An array that ends a word with a comma
 *  ('a', 'b') goes on in the next word. */
function startValue(args, i) {
  let value = args[i];
  while (value !== undefined && value.endsWith(',') && i + 1 < args.length) value += args[(i += 1)];
  return [value, i];
}

/** Start-Process's words sorted: the -FilePath value, the positional words, the -ArgumentList values, and newEnv:
 *  whether -UseNewEnvironment is given a value other than :$false. */
function startParts(args) {
  const parts = { file: undefined, positional: [], argList: [], newEnv: false };
  for (let i = 0; i < args.length; i += 1) {
    const p = startParam(args[i]);
    if (p === null) parts.positional.push(args[i]);
    if (p?.name === '-usenewenvironment') parts.newEnv ||= !/^\$false$/i.test(p.value ?? '');
    if (p === null || p.kind === 'switch') continue;
    let value = p.value;
    if (value === null) [value, i] = startValue(args, i + 1);
    if (p.kind === 'file') parts.file = value;
    else if (p.kind === 'args' && value !== undefined) parts.argList.push(value);
  }
  return parts;
}

// The program word stays one word when the string is read again.
const psQuote = (w) => (/[\s;|&(){}'"`$]/.test(w) ? `& '${w.replaceAll("'", "''")}'` : w);
/** The command Start-Process (saps, start) runs: the program (none for a URL; cmd start's empty title "" before it
 *  skipped), then the -ArgumentList values (PowerShell binds them right after the program), then the other words; an
 *  array's commas and line breaks read as word breaks. marker: -UseNewEnvironment starts it without the variable
 *  that marks Claude's shell. */
function startC(args) {
  const { file, positional, argList, newEnv } = startParts(args);
  if (positional[0] === '') positional.shift();
  const program = file ?? positional.shift();
  if (program === undefined || program.includes('://')) return null;
  const rest = [...argList, ...positional].flatMap((w) => w.split(/[,\r\n]/)).filter((w) => w !== '');
  return { text: [psQuote(program), ...rest].join(' '), dialect: 'ps', marker: newEnv };
}

const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish'];
const NESTED = new Map([
  ...SHELLS.map((name) => [name, shellC]),
  ['cmd', cmdC],
  ['pwsh', pwshC],
  ['powershell', (args) => pwshC(args) ?? powershellC(args)],
  ['eval', joined('sh')],
  ['iex', joined('ps', (w) => w === '-command')],
  ['invoke-expression', joined('ps', (w) => w === '-command')],
  ['start-process', startC],
  ['saps', startC],
  ['start', startC],
]);

// sh options that take the next word as their value, and -s (commands from stdin) alone or among others.
const SH_VALUES = new Set(['-o', '-O', '--rcfile', '--init-file']);
const SH_S = /^-[A-Za-z]*s[A-Za-z]*$/;
/** sh family (bash(1) INVOCATION): no -c string, and -s or no script operand past the options (- ends them). */
function shStdin(args) {
  const end = dropOptions(args, 0, SH_VALUES);
  const options = args.slice(0, end);
  if (options.some((w) => SH_C.test(w) || w === '--command')) return false;
  return options.some((w) => SH_S.test(w)) || end === args.length || args[end] === '/dev/stdin';
}

/** pwsh and powershell: the word that says what they run, the value of -Command, or the first positional word (the
 *  value of -File, pwsh's script, powershell's command); '' for -EncodedCommand, undefined for none. */
function psRunWord(args) {
  for (let i = 0; i < args.length; i += 1) {
    const [name, value] = psOption(args[i]);
    if (isPsEncoded(name)) return '';
    if (isPsCommand(name)) return valueAndRest(value, args, i)[0];
    if (!/^-./.test(name)) return name;
    if (isPsValue(name) && value === null) i += 1;
  }
  return undefined;
}

// Programs that run the text on their stdin as code: each one's dialect, and the test of its arguments (redirections
// dropped) that says it does so, which holds only when they name no command string and no script to run instead.
// sh family: see shStdin. pwsh and powershell (about_Pwsh): -Command - or -File -, or none of those, -EncodedCommand
// or a positional word. cmd (cmd /?): no /c, /k or /r. Invoke-Expression: always. source and .: of /dev/stdin. A
// program that xargs runs reads no stdin of the command (see stripPrefixes), and a backtick's commands read the stdin
// of the command around them (see backtick).
const STDIN_CODE = new Map([
  ...SHELLS.map((name) => [name, ['sh', shStdin]]),
  ['pwsh', ['ps', (args) => [undefined, '-'].includes(psRunWord(args))]],
  ['powershell', ['ps', (args) => [undefined, '-'].includes(psRunWord(args))]],
  ['cmd', ['cmd', (args) => !args.some((w) => CMD_C.test(w))]],
  ['iex', ['ps', () => true]],
  ['invoke-expression', ['ps', () => true]],
  ['source', ['sh', (args) => args[0] === '/dev/stdin']],
  ['.', ['sh', (args) => args[0] === '/dev/stdin']],
]);
// A redirection word (sh and PowerShell): a file descriptor or *, then < > >> <> >| <& >& or <<<, or &> or &>>; an
// operator alone takes the next word as its target.
const REDIRECT = /^(?:[\d*]*(?:<<<|<>|<&|>&|>>|>\||[<>])|&>>?)/;
/** args without their redirections, which the program does not get. */
function withoutRedirects(args) {
  const kept = [];
  for (let i = 0; i < args.length; i += 1) {
    const op = REDIRECT.exec(args[i])?.[0];
    if (op === undefined) kept.push(args[i]);
    else if (op === args[i]) i += 1;
  }
  return kept;
}

/** The dialect in which program, given args, runs its stdin as code, or undefined. */
function stdinDialect(program, args) {
  const code = STDIN_CODE.get(program);
  return code !== undefined && code[1](withoutRedirects(args)) ? code[0] : undefined;
}

// --- Walking a call ---

/** Queues as code in dialect (none: nothing) the texts on words' stdin: its stream's and those of the streams that
 *  flow into it. ctx.queued keeps the streams done per dialect, so a long pipeline costs one pass. */
function queueStdin(words, dialect, ctx) {
  if (dialect === undefined) return;
  const done = ctx.queued[dialect];
  for (const todo = [words.stdin]; todo.length > 0;) {
    const s = todo.pop();
    if (done.has(s)) continue;
    done.add(s);
    for (const text of s.texts) ctx.nested.push({ text, dialect });
    for (const up of s.ups) todo.push(up);
  }
}

/** One simple command: its normalised form added to ctx.out, a string it runs queued on ctx.nested, and the marker
 *  set when it starts that string without the variable that marks Claude's shell. */
function visit(words, dialect, ctx) {
  const { rest, stdin } = stripPrefixes(words, dialect, ctx);
  if (rest.length === 0) return;
  const program = programOf(rest[0]);
  ctx.out.commands.push([program, ...rest.slice(1)].join(' '));
  const inner = NESTED.has(program) ? NESTED.get(program)(rest.slice(1)) : null;
  if (inner !== null) ctx.nested.push(inner);
  if (inner?.marker === true) ctx.out.marker = true;
  if (stdin) queueStdin(words, stdinDialect(program, rest.slice(1)), ctx);
}

/** Adds text's normalised commands to out, outer ones first, then the nested ones up to MAX_DEPTH. */
function walk(text, dialect, depth, out) {
  if (/claude_code_child_session/i.test(text)) out.marker = true;
  const ctx = { out, nested: [], queued: { sh: new Set(), ps: new Set(), cmd: new Set() } };
  for (const words of tokenize(text, dialect, ctx.nested)) visit(words, dialect, ctx);
  if (depth < MAX_DEPTH) for (const n of ctx.nested) walk(n.text, n.dialect, depth + 1, out);
  return out;
}

/** Every simple command text would run, normalised, outer ones first, nested ones after.
 *  @param {string} text  @param {'sh'|'ps'|'cmd'} dialect  @returns {string[]} */
export function commandsOf(text, dialect) {
  return walk(text, dialect, 0, { commands: [], marker: false }).commands;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const compiled = new Map();

/** Whether the deny rule Bash(body) binds one simple command: text up to the first * is literal, * is any text, a
 *  trailing :* is ' *', and a trailing ' *' that is the only wildcard also binds the bare command.
 *  @param {string} body  @param {string} command  @returns {boolean} */
export function ruleMatches(body, command) {
  if (!compiled.has(body)) {
    const p = body.endsWith(':*') ? `${body.slice(0, -2)} *` : body;
    const re = new RegExp(`^${p.split('*').map(escapeRe).join('[\\s\\S]*')}$`);
    const bare = p.endsWith(' *') && p.indexOf('*') === p.length - 1 ? p.slice(0, -2) : null;
    compiled.set(body, { re, bare });
  }
  const { re, bare } = compiled.get(body);
  return re.test(command) || command === bare;
}

/** The hook's decision on one PreToolUse input.
 *  @param {unknown} input  @param {string[]} denyRules  @returns {{deny: false} | {deny: true, reason: string}} */
export function verdict(input, denyRules) {
  const command = input?.tool_input?.command;
  if (typeof command !== 'string') return { deny: false };
  const dialect = input.tool_name === 'PowerShell' ? 'ps' : 'sh';
  const { commands, marker } = walk(command, dialect, 0, { commands: [], marker: false });
  if (marker) return { deny: true, reason: MARKER_REASON };
  for (const c of commands) {
    const body = denyRules.find((b) => ruleMatches(b, c));
    if (body !== undefined) return { deny: true, reason: ruleReason(body, c) };
  }
  return { deny: false };
}

/** The Bash(...) bodies of permissions.deny; [] on anything unreadable.  @param {string} settingsText */
export function denyRulesOf(settingsText) {
  try {
    const deny = JSON.parse(settingsText.replace(/^\uFEFF/, ''))?.permissions?.deny;
    if (!Array.isArray(deny)) return [];
    return deny.filter((r) => typeof r === 'string' && r.startsWith('Bash(') && r.endsWith(')')).map((r) => r.slice(5, -1));
  } catch {
    return [];
  }
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const settings = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.claude', 'settings.json');
  const v = verdict(input, denyRulesOf(readFileSync(settings, 'utf8')));
  if (!v.deny) return;
  const hookSpecificOutput = { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: v.reason };
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput })}\n`);
}

if (isMain(import.meta.url)) {
  process.stdout.on('error', () => {});
  try {
    await main();
  } catch {
    // Nothing printed: the deny rules still stand, and a hook error would only add noise.
  }
  process.exitCode = 0;
}
