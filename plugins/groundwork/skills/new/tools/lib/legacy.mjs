// The legacy scripts a project still holds and the files that still call them: every git of the project (an
// umbrella's root and its repos), the copies groundwork's signature table knows by hash (pristine) or header
// (edited), the files that only share a known name (foreign), the reference lines, and whether the old gate can run
// on this machine. state.mjs prints them as its legacy lines; the move reads the same facts.
// Every git call runs under the env the caller gives (the fact env of state.mjs). Node stdlib, the gates' proc.mjs,
// text.mjs, hooks.mjs and check-docs.mjs, and files.mjs and rewrite.mjs beside it only; importing it runs nothing and
// prints nothing.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateOf } from '../../templates/gates/check-docs.mjs';
import { decoded, git } from '../../templates/gates/hooks.mjs';
import { canon, isUnder, resolveCommand, samePath, slash } from '../../templates/gates/lib/proc.mjs';
import { byteCompare, lines } from '../../templates/gates/lib/text.mjs';
import { readText } from './files.mjs';
import { legacyToken, loadLineMap, matchRow, rowsFor, shellOnlyShapes, STEMS } from './rewrite.mjs';

/** The stems of the legacy scripts, in byte order (kept in rewrite.mjs, whose line map reads them too). */
export { STEMS };

/** The subject of each git's move commit. */
export const MOVE_SUBJECT = 'chore(groundwork): move the gate scripts from bash to node';

/** The file in a git's folder that holds its move's commit message once apply reached its end. */
export const MOVE_MESSAGE = 'groundwork-migrate-msg.txt';
const MOVE_RECORD = 'groundwork-migrate.json';

const TABLE = fileURLToPath(new URL('../legacy-0.1.json', import.meta.url));
const TEMPLATES = fileURLToPath(new URL('../../templates/', import.meta.url));
const HOOK = '.githooks/pre-commit';
const RUNBOOK = 'docs/runbooks/trunk.md';
const TRUNK_LIB = 'gates/lib/trunk/';
// The rows of the ui-tokens unit (the token build, the contrast check and their color library), which move
// together; the table marks only the trunk unit.
const UI_TOKENS = ['gates/build-tokens.mjs', 'gates/check-contrast.mjs', 'gates/lib/color.mjs'];
// Rows whose file today's bundles still place at the same path, keeping the first lines: a copy equal to today's
// file is not a legacy copy, and any other copy is listed only beside a legacy script or a reference.
const SAME_PATH = new Set([...UI_TOKENS, 'gates/pre-commit', 'gates/pre-commit-umbrella']);
const SKIPPED_DIRS = new Set(['node_modules', '.worktrees']);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const ABSENT = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);
const CLOSED = /^(done|dropped|superseded)/;

/** @typedef {{template: string, project: string, unit: 'trunk' | null, sha256: string[], header: string}} LegacyRow */

/** The signature table shipped beside the tools.
 *  @returns {{tags: string[], files: LegacyRow[]}} */
export function loadTable() {
  return JSON.parse(readFileSync(TABLE, 'utf8'));
}

// read(), or null when the file is gone, below a file or a folder.
function orAbsent(read) {
  try {
    return read();
  } catch (err) {
    if (ABSENT.has(err?.code)) return null;
    throw err;
  }
}

// The bytes a signature is taken from: one leading BOM removed and every CRLF made LF.
function normalize(bytes) {
  const body = bytes.subarray(0, 3).equals(BOM) ? bytes.subarray(3) : bytes;
  return Buffer.from(body.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A header is text, the normalized bytes decoded as UTF-8 (the runbook's title holds a middle dot): the first line
// starting '#' for a trunk library script, else the first two lines joined by LF.
function headerOf(row, normalized) {
  const all = normalized.toString('utf8').split('\n');
  if (row.template.startsWith(TRUNK_LIB) && row.template.endsWith('.sh')) return all.find((l) => l.startsWith('#')) ?? null;
  return all.slice(0, 2).join('\n');
}

/** The class of a copy's bytes against its candidate rows (a hook has two): pristine when its hash is any of a row's,
 *  edited when its header is a row's, else foreign (against the first row).
 *  @param {Buffer} bytes  @param {LegacyRow[]} rows  @returns {{entry: LegacyRow, state: 'pristine'|'edited'|'foreign'}} */
function classify(bytes, rows) {
  const normalized = normalize(bytes);
  const hash = hashOf(normalized);
  const pristine = rows.find((row) => row.sha256.includes(hash));
  if (pristine !== undefined) return { entry: pristine, state: 'pristine' };
  const edited = rows.find((row) => headerOf(row, normalized) === row.header);
  if (edited !== undefined) return { entry: edited, state: 'edited' };
  return { entry: rows[0], state: 'foreign' };
}

// Whether bytes at rel are the file today's bundle places there for one of rows.
function isToday(rel, bytes, rows) {
  const normalized = normalize(bytes);
  return rows.some((row) => SAME_PATH.has(row.template) && row.project === rel
    && orAbsent(() => normalize(readFileSync(path.join(TEMPLATES, row.template))).equals(normalized)) === true);
}

// git's file list of top: the tracked paths, then the untracked ones git does not ignore, each once, none under
// node_modules/ or .worktrees/.
function candidatesOf(top, env) {
  const listed = (args) => git(top, env, ['ls-files', '-z', ...args]).stdout.toString('utf8').split('\0').filter((p) => p !== '');
  const seen = new Set();
  const out = [];
  for (const [tracked, names] of [[true, listed([])], [false, listed(['--others', '--exclude-standard'])]]) {
    for (const rel of names) {
      if (seen.has(rel) || rel.split('/').some((segment) => SKIPPED_DIRS.has(segment))) continue;
      seen.add(rel);
      out.push({ rel, tracked });
    }
  }
  return out;
}

// The candidate rows of each path: the gates and the ui-tokens files by basename anywhere, a trunk library file only
// beside a matched trunk entry script (<its folder>/lib/trunk/<basename>), the hook and the runbook only at their path.
function matchOf(table, candidates) {
  const byName = new Map();
  const trunkLib = new Map();
  const hooks = [];
  let runbook = null;
  for (const row of table.files) {
    if (row.project === HOOK) hooks.push(row);
    else if (row.project === RUNBOOK) runbook = row;
    else if (row.template.startsWith(TRUNK_LIB)) trunkLib.set(path.posix.basename(row.project), row);
    else byName.set(path.posix.basename(row.project), row);
  }
  const trunkEntry = byName.get('trunk.sh');
  const libDirs = new Set(candidates.filter((c) => byName.get(path.posix.basename(c.rel)) === trunkEntry)
    .map((c) => path.posix.join(path.posix.dirname(c.rel), 'lib', 'trunk')));
  return (rel) => {
    if (rel === HOOK) return hooks;
    if (rel === RUNBOOK) return runbook === null ? [] : [runbook];
    const base = path.posix.basename(rel);
    if (byName.has(base)) return [byName.get(base)];
    if (trunkLib.has(base) && libDirs.has(path.posix.dirname(rel))) return [trunkLib.get(base)];
    return [];
  };
}

/** The legacy copies in the git at top, in byte order of path; a copy equal to the file today's bundle places at its
 *  path is no legacy copy and is left out.
 *  @param {string} top  @param {{files: LegacyRow[]}} table  @param {NodeJS.ProcessEnv} env  the git env
 *  @param {{rel: string, tracked: boolean}[]} [candidates]  git's file list of top, when the caller has it
 *  @returns {{path: string, entry: LegacyRow, state: 'pristine'|'edited'|'foreign', tracked: boolean}[]} */
export function detect(top, table, env, candidates = candidatesOf(top, env)) {
  const rowsOf = matchOf(table, candidates);
  const found = [];
  for (const { rel, tracked } of candidates) {
    const rows = rowsOf(rel);
    if (rows.length === 0) continue;
    const bytes = orAbsent(() => readFileSync(path.join(top, rel)));
    if (bytes === null || isToday(rel, bytes, rows)) continue;
    found.push({ path: rel, ...classify(bytes, rows), tracked });
  }
  return found.sort((a, b) => byteCompare(a.path, b.path));
}

/** The unit a row moves with: 'trunk' (the entry script and its library), 'ui-tokens' (the token build, the contrast
 *  check and their color library), or null for a file that moves alone.
 *  @param {LegacyRow} entry  @returns {'trunk' | 'ui-tokens' | null} */
export function unitOf(entry) {
  return entry.unit ?? (UI_TOKENS.includes(entry.template) ? 'ui-tokens' : null);
}

/** The units with an edited copy among found (detect's result): one edited member makes its whole unit edited.
 *  @param {{entry: LegacyRow, state: string}[]} found  @returns {Set<'trunk' | 'ui-tokens'>} */
export function editedUnits(found) {
  return new Set(found.filter((f) => f.state === 'edited').map((f) => unitOf(f.entry)).filter((unit) => unit !== null));
}

// How a file of the git is scanned for references, or null when it is not one the scan reads.
function scanKindOf(rel) {
  if (rel === 'package.json') return 'package';
  if (rel === '.claude/settings.json') return 'settings';
  if (rel === 'docs/ledger.md') return 'ledger';
  if (rel === 'Makefile' || rel === 'CLAUDE.md' || rel.endsWith('/CLAUDE.md')) return 'lines';
  if (rel === 'docs/plans/handoff.md' || rel === 'docs/plans/status.md') return 'lines';
  if (/^\.githooks\/[^/]+$/.test(rel) || /^\.github\/workflows\/[^/]*\.y[^/]*ml$/.test(rel)) return 'lines';
  if (/^docs\/runbooks\/[^/]+\.md$/.test(rel)) return 'lines';
  if (/^docs\/(plans|specs)\/[^/]+\.md$/.test(rel)) return 'open-doc';
  return null;
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// The JSON object a JSON scan reads, or null when the file is none (its lines are scanned instead).
function jsonObject(text) {
  try {
    const doc = JSON.parse(text);
    return isObject(doc) ? doc : null;
  } catch {
    return null;
  }
}

// The strings a JSON scan reads, each with its key: package.json's script values by name, settings' permission rules
// by place.
function jsonStrings(doc, kind) {
  if (kind === 'package') return isObject(doc.scripts) ? Object.entries(doc.scripts).filter(([, v]) => typeof v === 'string') : [];
  if (!isObject(doc.permissions)) return [];
  return ['allow', 'deny', 'ask'].flatMap((list) => (Array.isArray(doc.permissions[list]) ? doc.permissions[list] : []))
    .filter((v) => typeof v === 'string').map((v, i) => [i, v]);
}

/** The lines of a text file the reference scan reads (CR folded, no BOM): a ledger up to its first table row; an
 *  open plan or spec whole, a closed one not at all; any other kind whole.
 *  @param {string} text  @param {string} kind  scannedFiles' kind  @returns {string[]} */
export function scannedLines(text, kind) {
  const all = lines(text);
  if (kind === 'ledger') {
    const table = all.findIndex((l) => l.startsWith('| '));
    return table === -1 ? all : all.slice(0, table);
  }
  if (kind === 'open-doc') {
    const state = stateOf(all);
    return state !== null && CLOSED.test(state) ? [] : all;
  }
  return all;
}

/** The line number (from 1) of the first of a JSON file's lines holding s as a JSON string, or null.
 *  @param {string[]} all  @param {string} s  @returns {number | null} */
export function jsonLineOf(all, s) {
  const quoted = JSON.stringify(s);
  const i = all.findIndex((line) => line.includes(quoted));
  return i === -1 ? null : i + 1;
}

// What a scanned file holds: its references and its shell-only shapes, each by key (a line index, or a JSON file's
// string key) with the line number (from 1) and the line, or for a JSON string the first line holding it and the
// string, and a package script's name.
function scanOf(rel, kind, text, hasToken, hits) {
  const doc = kind === 'package' || kind === 'settings' ? jsonObject(text) : null;
  if (doc !== null) {
    const all = lines(text);
    const ref = (key, s) => ({ key, n: jsonLineOf(all, s), line: s, ...(kind === 'package' ? { name: key } : {}) });
    const hit = jsonStrings(doc, kind).filter(([, s]) => hasToken(s)).map(([key, s]) => ref(key, s));
    const shapes = kind === 'package' ? shellOnlyShapes({ pkg: doc }).scripts.map((name) => ref(name, doc.scripts[name])) : [];
    return { hit, shapes };
  }
  const read = scannedLines(text, kind);
  const hit = read.flatMap((line, i) => (hits(line) ? [{ key: i, n: i + 1, line }] : []));
  const shapes = rel === 'Makefile' ? shellOnlyShapes({ makefile: text }).lines.map((i) => ({ key: i, n: i + 1, line: read[i] ?? '' })) : [];
  return { hit, shapes };
}

// Whether the hook of the git at top is a pristine or edited legacy copy: detect's class of it when the caller has
// it (null: detect lists no hook there), else read and classified here.
function legacyHook(top, hookClass) {
  if (hookClass !== undefined) return hookClass === 'pristine' || hookClass === 'edited';
  const hook = orAbsent(() => readFileSync(path.join(top, HOOK)));
  if (hook === null) return false;
  const hookRows = loadTable().files.filter((row) => row.project === HOOK);
  return !isToday(HOOK, hook, hookRows) && classify(hook, hookRows).state !== 'foreign';
}

/** The files of the git at top the reference scan reads, in byte order: git's file list (scanKindOf names its kinds)
 *  and an ignored CLAUDE.md at the top (an umbrella repo's), each with its kind and whether git tracks it.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env
 *  @param {{rel: string, tracked: boolean}[]} [candidates]  git's file list of top, when the caller has it
 *  @returns {{file: string, kind: string, tracked: boolean}[]} */
export function scannedFiles(top, env, candidates = candidatesOf(top, env)) {
  const files = new Map(candidates.filter((c) => scanKindOf(c.rel) !== null).map((c) => [c.rel, c.tracked]));
  if (!files.has('CLAUDE.md') && orAbsent(() => statSync(path.join(top, 'CLAUDE.md')).isFile()) === true) {
    files.set('CLAUDE.md', false);
  }
  return [...files.keys()].sort(byteCompare).map((file) => ({ file, kind: scanKindOf(file), tracked: files.get(file) }));
}

/** Each reference of the files of the git at top that still call a legacy script, by file in byte order: a line (or
 *  JSON string) holding a legacy token whose stem has no foreign copy in that git, or a line a line map row's old line
 *  matches (a {{name}} in it matching any non-empty text), counting only the rows that name no such stem: the move
 *  leaves the lines of the others to the token rule. The shell-only shapes of package.json and the Makefile
 *  (rewrite.mjs shellOnlyShapes) count too, but only when the git already has such a line or legacy is set (the git
 *  holds a pristine or edited legacy script): a project of today may keep them. Each reference gives its line number
 *  (from 1; a JSON string's is the first line holding it, or null), its line (a JSON string: the string) and, for a
 *  package script, the script's name.
 *  The hook is not scanned when it is a pristine or edited legacy copy (the move replaces or carries it whole); an
 *  ignored CLAUDE.md at the top (an umbrella repo's) is. A caller that ran detect on the same git passes git's file
 *  list as candidates and detect's class of the hook as hookClass (null when detect lists no hook), so neither is
 *  read again.
 *  @param {string} top
 *  @param {{foreign?: Set<string>, map?: import('./rewrite.mjs').LineRow[], legacy?: boolean,
 *    candidates?: {rel: string, tracked: boolean}[], hookClass?: 'pristine'|'edited'|'foreign'|null}} ctx
 *  @param {NodeJS.ProcessEnv} env
 *  @returns {{file: string, refs: {n: number | null, line: string, name?: string}[]}[]} */
export function refLinesOf(top, { foreign = new Set(), map = [], legacy = false, candidates, hookClass } = {}, env) {
  // The legacy tokens of the stems with no foreign copy here, or null when every stem is foreign.
  const token = legacyToken(STEMS.filter((stem) => !foreign.has(stem)));
  const rows = rowsFor(map, new Set(STEMS.filter((stem) => !foreign.has(stem))));
  const hasToken = (s) => token !== null && token.test(s);
  const hits = (line) => hasToken(line) || matchRow(line, rows) !== null;
  const rels = new Set(scannedFiles(top, env, candidates).map((f) => f.file));
  if (rels.has(HOOK) && legacyHook(top, hookClass)) rels.delete(HOOK);
  const scans = [];
  for (const rel of rels) {
    const read = orAbsent(() => readText(path.join(top, rel)));
    if (read !== null) scans.push({ file: rel, ...scanOf(rel, scanKindOf(rel), read.text, hasToken, hits) });
  }
  const shaped = legacy || scans.some((scan) => scan.hit.length > 0);
  return scans.flatMap(({ file, hit, shapes }) => {
    const refs = new Map();
    for (const ref of [...hit, ...(shaped ? shapes : [])]) if (!refs.has(ref.key)) refs.set(ref.key, ref);
    return refs.size > 0 ? [{ file, refs: [...refs.values()].map(({ key, ...ref }) => ref) }] : [];
  });
}

/** The files of the git at top that still call a legacy script, in byte order, each with its number of references
 *  (refLinesOf).
 *  @param {string} top
 *  @param {{foreign?: Set<string>, map?: import('./rewrite.mjs').LineRow[], legacy?: boolean}} ctx
 *  @param {NodeJS.ProcessEnv} env
 *  @returns {{file: string, n: number}[]} */
export function refsOf(top, ctx = {}, env) {
  return refLinesOf(top, ctx, env).map(({ file, refs }) => ({ file, n: refs.length }));
}

/** The oldest commit of the git at top whose blob at rel, normalized, hashes to one of entry.sha256; null when none
 *  does (no commit holds groundwork's copy there).
 *  @param {string} top  @param {string} rel  @param {LegacyRow} entry  @param {NodeJS.ProcessEnv} env
 *  @returns {string | null} */
export function pristineCommit(top, rel, entry, env) {
  const log = git(top, env, ['--literal-pathspecs', 'log', '--reverse', '--format=%H', '--', rel], [0, 128]);
  if (log.status !== 0) return null;
  for (const sha of decoded(log.stdout).split('\n').filter((l) => l !== '')) {
    const blob = git(top, env, ['cat-file', 'blob', `${sha}:${rel}`], [0, 128]);
    if (blob.status === 0 && entry.sha256.includes(hashOf(normalize(blob.stdout)))) return sha;
  }
  return null;
}

/** Whether the old gate can run here: never on Windows, else when its shell is found on PATH.
 *  @returns {'runnable' | 'not-on-this-os'} */
export function oldGate() {
  return process.platform !== 'win32' && resolveCommand('bash') !== null ? 'runnable' : 'not-on-this-os';
}

/** The rows of the '## Repo map' table in the lines of a CLAUDE.md: each row's index, the folder it names (its first
 *  code span) and whether its fourth cell starts 'skipped'; null without that heading.
 *  @param {string[]} doc  @returns {{at: number, folder: string, skipped: boolean}[] | null} */
export function repoMapRows(doc) {
  const at = doc.findIndex((l) => l.startsWith('## Repo map'));
  if (at === -1) return null;
  const rows = [];
  for (let i = at + 1; i < doc.length && !doc[i].startsWith('#'); i += 1) {
    const span = doc[i].startsWith('|') ? /`([^`]+)`/.exec(doc[i]) : null;
    if (span === null) continue;
    const folder = span[1].trim().replace(/^\.\//, '').replace(/\/+$/, '');
    if (folder !== '') rows.push({ at: i, folder, skipped: (doc[i].split('|')[4] ?? '').trim().startsWith('skipped') });
  }
  return rows;
}

// The folders the '## Repo map' table of root/CLAUDE.md names with whether a row marks each one skipped; null
// without that heading.
function repoMapOf(root) {
  const read = orAbsent(() => readText(path.join(root, 'CLAUDE.md')));
  if (read === null) return null;
  const rows = repoMapRows(lines(read.text));
  if (rows === null) return null;
  const map = new Map();
  for (const { folder, skipped } of rows) map.set(folder, (map.get(folder) ?? false) || skipped);
  return map;
}

// Whether folder (relative to root) is a folder inside root, not .worktrees, holding a .git file or folder.
function holdsGit(root, folder) {
  const dir = path.join(root, folder);
  if (folder.split('/').includes('.worktrees') || samePath(dir, root) || !isUnder(dir, root)) return false;
  try {
    const dotGit = statSync(path.join(dir, '.git'));
    return statSync(dir).isDirectory() && (dotGit.isDirectory() || dotGit.isFile());
  } catch {
    return false;
  }
}

/** The gits of the project at root (the canon git top): '.' first; with '## Repo map' in root/CLAUDE.md also every
 *  folder a map row names that the row does not mark skipped, and every direct subfolder the map does not mark
 *  skipped, each when it holds .git, in byte order. Never .worktrees/.
 *  @param {string} root  @returns {{key: string, top: string}[]} */
export function gitsOf(root) {
  const map = repoMapOf(root);
  const gits = [{ key: '.', top: root }];
  if (map === null) return gits;
  const keys = new Set([...map].filter(([folder, skipped]) => !skipped && holdsGit(root, folder)).map(([folder]) => slash(folder)));
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && map.get(entry.name) !== true && holdsGit(root, entry.name)) keys.add(entry.name);
  }
  return [...gits, ...[...keys].sort(byteCompare).map((key) => ({ key, top: canon(path.join(root, key)) }))];
}

/** Whether root/CLAUDE.md has the '## Repo map' heading of an umbrella's docs git.
 *  @param {string} root  @returns {boolean} */
export function hasRepoMap(root) {
  return repoMapOf(root) !== null;
}

// Whether git can use the repository at top: a stale .git pointer in an umbrella folder holds no facts.
function usable(top, env) {
  const r = git(top, env, ['rev-parse', '--is-inside-work-tree'], [0, 128]);
  return r.status === 0 && decoded(r.stdout) === 'true';
}

/** The gits of gitsOf(root) that git can read: '.' always, a folder whose .git pointer is stale never.
 *  @param {string} root  @param {NodeJS.ProcessEnv} env  @returns {{key: string, top: string}[]} */
export function readableGits(root, env) {
  return gitsOf(root).filter(({ key, top }) => key === '.' || usable(top, env));
}

/** The side names the trunk markers (branch.<name>.trunk) of the git at top name.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env  @returns {string[]} */
export function markersOf(top, env) {
  const r = git(top, env, ['config', '--local', '-z', '--get-regexp', '^branch\\..+\\.trunk$'], [0, 1]);
  return r.stdout.toString('utf8').split('\0').map((rec) => /^branch\.(.+)\.trunk(?:\n|$)/.exec(rec)?.[1])
    .filter((name) => name !== undefined);
}

/** The newest commit of main (or of ref) in the git at top whose subject is the move's, or null when it holds none.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env  @param {string} [ref]  @returns {string | null} */
export function moveCommitOf(top, env, ref = 'refs/heads/main') {
  const args = ['log', '--format=%H %s', '--fixed-strings', `--grep=${MOVE_SUBJECT}`, ref, '--'];
  const r = git(top, env, args, [0, 128]);
  if (r.status !== 0) return null;
  const hit = decoded(r.stdout).split('\n').find((line) => line.slice(line.indexOf(' ') + 1) === MOVE_SUBJECT);
  return hit === undefined ? null : hit.slice(0, hit.indexOf(' '));
}

/** HEAD's sha in the git at top, or null before the first commit.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env  @returns {string | null} */
export function headShaOf(top, env) {
  const r = git(top, env, ['rev-parse', '-q', '--verify', 'HEAD'], [0, 1, 128]);
  return r.status === 0 ? decoded(r.stdout) : null;
}

/** Where the git at top keeps the record of a move, the record being written (renamed over it once whole) and the
 *  message of its commit: git's own paths for them, resolved against top.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env  @returns {{record: string, tmp: string, message: string}} */
export function moveFilesOf(top, env) {
  const out = decoded(git(top, env, ['rev-parse', '--git-path', MOVE_RECORD, '--git-path', MOVE_MESSAGE]).stdout);
  const [record, message] = out.split('\n').map((p) => path.resolve(top, p.replace(/\r$/, '')));
  return { record, tmp: `${record}.tmp`, message };
}

const listOf = (v) => (Array.isArray(v) ? v : []);

// The paths a move's record holds: those it created, removed and changed.
const recordPaths = (record) => [...listOf(record.created),
  ...[...listOf(record.removed), ...listOf(record.touched)].map((e) => (isObject(e) ? e.path : undefined))]
  .filter((rel) => typeof rel === 'string' && rel !== '');

/** The record of a move in the git at top that has not finished, or null: read gives the record its file holds (null
 *  for none); its head is HEAD (null before the first commit), and its apply stopped part way (it writes the message
 *  file last) or a path it holds is still staged. A move that staged nothing (a teammate's clone) or whose paths were
 *  committed has finished: its record stays for undo only, whatever else the user stages. Plan and state judge by it.
 *  @param {string} top  @param {NodeJS.ProcessEnv} env  @param {(file: string) => object | null} read
 *  @returns {{record: object, done: boolean, files: {record: string, tmp: string, message: string}} | null} */
export function liveMoveOf(top, env, read) {
  const files = moveFilesOf(top, env);
  const record = read(files.record);
  if (record === null || record.head !== headShaOf(top, env)) return null;
  const done = orAbsent(() => lstatSync(files.message)) !== null;
  const paths = recordPaths(record);
  const staged = paths.length > 0
    && git(top, env, ['--literal-pathspecs', 'diff', '--cached', '--quiet', '--', ...paths], [0, 1]).status === 1;
  return done && !staged ? null : { record, done, files };
}

// A record as state reads it: the JSON object its file holds, or null (plan names a record it cannot read).
function recordAt(file) {
  const text = orAbsent(() => readFileSync(file, 'utf8'));
  return text === null ? null : jsonObject(text);
}

/** The sides the legacy trunk opened that a checkout still holds after it moved off that trunk, or null when it has
 *  not moved: the git that held the trunk (the single repo, or an umbrella's root) holds scripts/trunk.mjs and no
 *  pristine or edited copy of the trunk unit. A side is a marker side of a code git (the single repo, or each repo
 *  of an umbrella) whose branch does not hold that git's move commit; a git whose main holds none has no side to
 *  judge. Each side gives its spot, relative to root: .worktrees/<name>, or .worktrees/<name>/<repo> in an umbrella.
 *  @param {string} root  @param {{key: string, top: string}[]} gits  readableGits(root)
 *  @param {ReturnType<typeof detect>} found  detect's result at root  @param {NodeJS.ProcessEnv} env
 *  @returns {{key: string, top: string, name: string, spot: string}[] | null} */
export function legacySidesOf(root, gits, found, env) {
  const trunk = orAbsent(() => statSync(path.join(root, 'scripts', 'trunk.mjs')).isFile()) === true;
  if (!trunk || found.some((f) => unitOf(f.entry) === 'trunk' && f.state !== 'foreign')) return null;
  const umbrella = hasRepoMap(root);
  const sides = [];
  for (const { key, top } of gits.filter((g) => (g.key === '.') !== umbrella)) {
    // main's history is read only in a git with a marker.
    const names = markersOf(top, env);
    const move = names.length === 0 ? null : moveCommitOf(top, env);
    if (move === null) continue;
    for (const name of names) {
      // 0: the side holds the move; 128: no branch of that name.
      if (git(top, env, ['merge-base', '--is-ancestor', move, `refs/heads/${name}`], [0, 1, 128]).status !== 1) continue;
      sides.push({ key, top, name, spot: umbrella ? `.worktrees/${name}/${key}` : `.worktrees/${name}` });
    }
  }
  return sides.sort((a, b) => byteCompare(a.name, b.name) || byteCompare(a.key, b.key));
}

/** The legacy facts of the git at top and whether it moves. found is detect's result; foreign the stems with a
 *  foreign copy there; refs refsOf's result, shell-only shapes counted when the git holds a pristine or edited legacy
 *  script. The git moves when it holds such a script or refs finds a file: the hook and ui-tokens copies and the
 *  shell-only shapes count only beside one of those, and the trunk runbook never makes a git move.
 *  @param {string} top  @param {{table: {files: LegacyRow[]}, map: import('./rewrite.mjs').LineRow[]}} shared
 *  @param {NodeJS.ProcessEnv} env
 *  @returns {{found: ReturnType<typeof detect>, foreign: Set<string>, refs: {file: string, n: number}[], moves: boolean}} */
export function legacyOf(top, { table, map }, env) {
  // git's file list and the hook's class are read once, for the copies and the references alike.
  const candidates = candidatesOf(top, env);
  const found = detect(top, table, env, candidates);
  const foreign = new Set(found.filter((f) => f.state === 'foreign').map((f) => path.posix.basename(f.entry.project))
    .filter((name) => name.endsWith('.sh')).map((name) => name.slice(0, -3)).filter((stem) => STEMS.includes(stem)));
  const script = found.some((f) => f.entry.project.endsWith('.sh') && f.state !== 'foreign');
  const hookClass = found.find((f) => f.path === HOOK)?.state ?? null;
  const refs = refsOf(top, { foreign, map, legacy: script, candidates, hookClass }, env);
  return { found, foreign, refs, moves: script || refs.length > 0 };
}

/** state.mjs's legacy lines for the project at root (the canon top of the cwd's git, or null outside a work tree):
 *  per git, 'legacy: <git> <path> <state> tracked|untracked' for each copy but the runbook and
 *  'legacy-refs: <git> <file> <n>' for each referencing file, 'legacy-refs: <git> <spot> 1' for each side the
 *  legacy trunk opened in a checkout that moved off it (legacySidesOf; the spot relative to root), and
 *  'legacy-refs: <git> <record> 1' when the git holds the record of a move not finished there (liveMoveOf; the
 *  record's path relative to that git), so stage 0 comes back to it; 'legacy: none' when no git has any; then the
 *  old-gate line. The hook and ui-tokens copies are listed only in a git that moves (legacyOf). No git runs when
 *  root or envOf() is null.
 *  @param {string | null} root  @param {() => NodeJS.ProcessEnv | null} envOf  @returns {string[]} */
export function legacyLines(root, envOf) {
  const old = `old-gate: ${oldGate()}`;
  const env = root === null ? null : envOf();
  if (env === null) return ['legacy: none', old];
  const shared = { table: loadTable(), map: loadLineMap() };
  const files = [];
  const refs = [];
  const gits = readableGits(root, env);
  let sides = [];
  for (const { key, top } of gits) {
    const { found, refs: scanned, moves } = legacyOf(top, shared, env);
    // The root comes first, so its sides are known before any repo's.
    if (key === '.') sides = legacySidesOf(root, gits, found, env) ?? [];
    for (const f of found) {
      if (f.entry.project === RUNBOOK || (SAME_PATH.has(f.entry.template) && !moves)) continue;
      files.push(`legacy: ${key} ${f.path} ${f.state} ${f.tracked ? 'tracked' : 'untracked'}`);
    }
    refs.push(...scanned.map((r) => `legacy-refs: ${key} ${r.file} ${r.n}`),
      ...sides.filter((s) => s.key === key).map((s) => `legacy-refs: ${key} ${s.spot} 1`));
    const live = liveMoveOf(top, env, recordAt);
    if (live !== null) refs.push(`legacy-refs: ${key} ${slash(path.relative(top, live.files.record))} 1`);
  }
  return [...files, ...refs, ...(files.length + refs.length === 0 ? ['legacy: none'] : []), old];
}
