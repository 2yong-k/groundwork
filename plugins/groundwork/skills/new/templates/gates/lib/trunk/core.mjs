// @ts-check
// trunk's shared checks: the root, mode and repos, the refusals, the lock, plan heads, the milestone table, side branch
// states, the side worktree conditions, stash and reflog orphans, temp cleanup. Arguments that resolve commits take
// refs/heads/<name>; arguments that take a branch name take the short name. A same-named tag would otherwise win the
// lookup, and refs/heads/ in a name argument makes a new branch of it. Importing it runs nothing.
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { outsideFences, BOX, stateOf } from '../../check-docs.mjs';
import { byteCompare, lines } from '../text.mjs';
import { git } from './git.mjs';
import { err, onExit, out, TrunkExit } from './io.mjs';
import { lockRelease, lockTake, realOps } from './lock.mjs';
import { canon, isForeignAbs, isUnder, posixKey, samePath, show } from './paths.mjs';
import { sleep } from './spawn.mjs';

const isWin = process.platform === 'win32';
const HEAD_LINES = 15;
const UMBRELLA_LINE = /^[A-Za-z0-9._-]+-\*\/$/;
const SIDE_LINE = /^>? ?Side branch: /;
const BOX_OPEN = new RegExp(`^${BOX} \\]`);
const VERSION = /^v[0-9]+\.[0-9]+\.[0-9]+$/;
const RENAME_RETRY = ['EPERM', 'EBUSY', 'EACCES'];
const IN_PROGRESS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer'];
/** @type {Record<string, string>} */
const SIDE_KEYS = { side: 'Side branch', milestone: 'Milestone', review: 'Review', wait: 'Waiting', hold: 'On hold' };

/**
 * root: the main checkout (umbrella folder or single repo), canonical. keys: '.' for a single repo, the unit names of
 * an umbrella in byte order (never its docs git, whose key is '.' too); repos: their folders. stateDir holds the lock,
 * merge records and logs; tmpRoot the temp worktrees.
 * @typedef {{root: string, mode: 'single'|'umbrella', umb: string, keys: string[], repos: string[], stateDir: string,
 *   tmpRoot: string, scriptDir: string, git: import('./git.mjs').GitInfo, io: import('./io.mjs').Io}} Ctx
 */
/** @typedef {'ok'|'locked'|'prunable'} WtState */
/** @typedef {{state: WtState, branch: string, path: string}} Worktree */
/** @typedef {'side'|'half-made'|'prunable'|'no-marker'|'bad-marker'|'elsewhere'|'locked'|'none'} SideState */
/** @typedef {{version: string, state: string, date: string, name: string, qa: string}} Milestone */
/**
 * The git answers one read-only scan shares, by repo and arguments. A command that changes a repo passes none, so
 * each check sees the changes before it.
 * @typedef {Map<string, import('./git.mjs').GitResult>} GitCache
 */

/**
 * @param {string} file
 * @returns {string|null} its UTF-8 text, or null when it cannot be read
 */
export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** @param {string} p */
export function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** @param {string} p */
export function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} p true for a path that exists, a dangling link included */
export function isThere(p) {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** @param {string} s */
export const firstLine = (s) => lines(s)[0] ?? '';

/**
 * Runs a file step; on win32 one that fails on a file another process holds open (a virus scanner, the browser) is
 * tried again, five times 100 ms apart.
 * @param {() => void} step
 */
async function retriedOnWin(step) {
  for (let retries = 0; ; retries += 1) {
    try {
      step();
      return;
    } catch (e) {
      const code = /** @type {{code?: unknown}} */ (e).code;
      if (!isWin || retries >= 5 || typeof code !== 'string' || !RENAME_RETRY.includes(code)) throw e;
    }
    await sleep(100);
  }
}

/**
 * Renames from to to, retried on win32 while another process holds the file.
 * @param {string} from
 * @param {string} to
 */
export async function renameRetried(from, to) {
  await retriedOnWin(() => renameSync(from, to));
}

/**
 * Removes the file (none there is fine), retried on win32 while another process holds it.
 * @param {string} file
 */
export async function removeRetried(file) {
  await retriedOnWin(() => rmSync(file, { force: true }));
}

/**
 * The names in dir, dot names skipped, in byte order; none when it cannot be listed.
 * @param {string} dir
 */
export function namesIn(dir) {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith('.')).sort(byteCompare);
  } catch {
    return [];
  }
}

// The root is the parent of the common git dir of the git that holds scriptDir, so the copy in a side worktree finds
// the main checkout too. The umbrella name is that of the root .gitignore's first umbrella line (the name, then -*/),
// which the umbrella scaffold writes: the folder name can differ from the project's. Without that line it is a single
// repo, even with a git folder named like the root beside its files (a reference clone).
/**
 * The root, mode and repos.
 * @param {string} scriptDir
 * @param {import('./git.mjs').GitInfo} gitInfo
 * @param {import('./io.mjs').Io} io
 * @returns {Promise<Ctx>}
 */
export async function trunkInit(scriptDir, gitInfo, io) {
  const r = await git({ root: scriptDir, git: gitInfo, io }, scriptDir, ['rev-parse', '--git-common-dir'], { stderr: 'drop' });
  if (r.code !== 0 || firstLine(r.out) === '') {
    err(io, `trunk.mjs: ${show(scriptDir)} is not inside a git repo`);
    throw new TrunkExit(2);
  }
  const root = canon(path.dirname(path.resolve(scriptDir, firstLine(r.out))));
  const line = lines(readText(path.join(root, '.gitignore')) ?? '').find((l) => UMBRELLA_LINE.test(l));
  const named = line === undefined ? '' : line.slice(0, -'-*/'.length);
  const keys = named === '' ? [] : unitKeys(root, named);
  const umb = keys.length > 0 ? named : '';
  const ctx = {
    root,
    mode: /** @type {'single'|'umbrella'} */ (umb === '' ? 'single' : 'umbrella'),
    umb,
    keys: umb === '' ? ['.'] : keys,
    repos: /** @type {string[]} */ ([]),
    stateDir: path.join(root, '.superpowers', 'trunk'),
    tmpRoot: path.join(root, '.worktrees', '.trunk-tmp'),
    scriptDir,
    git: gitInfo,
    io,
  };
  ctx.repos = ctx.keys.map((key) => repoDir(ctx, key));
  return ctx;
}

/**
 * The unit keys of an umbrella: folders <umb>-<key> holding a .git, in byte order.
 * @param {string} root
 * @param {string} umb
 */
function unitKeys(root, umb) {
  let names;
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(`${umb}-`) && isDir(path.join(root, name)) && existsSync(path.join(root, name, '.git')))
    .sort(byteCompare)
    .map((name) => name.slice(umb.length + 1));
}

/**
 * @param {Ctx} ctx
 * @param {string} key
 */
export function repoDir(ctx, key) {
  return key === '.' ? ctx.root : path.join(ctx.root, `${ctx.umb}-${key}`);
}

/**
 * Where that repo's side worktree lives.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 */
export function spot(ctx, key, name) {
  return ctx.mode === 'single' ? path.join(ctx.root, '.worktrees', name) : path.join(ctx.root, '.worktrees', name, `${ctx.umb}-${key}`);
}

/**
 * The path of the generated CLAUDE.md in that repo's side worktree of an umbrella.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 */
export function stubPath(ctx, key, name) {
  return path.join(spot(ctx, key, name), 'CLAUDE.md');
}

/**
 * True when git tracks CLAUDE.md in that repo's side worktree: the repo's own rules file, which open never writes the
 * stub over and which a side must not delete (a merge would take it off main).
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 */
export async function stubTracked(ctx, key, name) {
  return (await git(ctx, spot(ctx, key, name), ['ls-files', '--error-unmatch', '--', 'CLAUDE.md'], { stderr: 'drop' })).code === 0;
}

/**
 * The fourth line of a stub, around the three places that name the root.
 * @param {Ctx} ctx
 * @param {string} key
 * @returns {[string, string, string, string]}
 */
function stubLine4Parts(ctx, key) {
  return [
    'This side branch worktree has no docs of its own. Rules: `',
    `/${ctx.umb}-${key}/CLAUDE.md` + '` (edit them there). Docs: `',
    '/docs/` and `',
    '/CONTEXT.md` (the umbrella main checkout); `../docs/` and `../CONTEXT.md` in the rules mean those.',
  ];
}

/**
 * The bytes open writes as CLAUDE.md in each repo worktree of an umbrella side: the repo's own CLAUDE.md is ignored
 * by git, so a new worktree has none. Claude Code reads the import, which is relative to the stub so it survives a
 * moved umbrella; the absolute paths sit in code spans, where an @ is never read as an import.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @returns {string}
 */
export function stubText(ctx, key, name) {
  const stub = stubPath(ctx, key, name);
  const rel = path.relative(path.dirname(stub), path.join(repoDir(ctx, key), 'CLAUDE.md')).split(path.sep).join('/').replaceAll(' ', '\\ ');
  const [a, b, c, d] = stubLine4Parts(ctx, key);
  const root = show(ctx.root);
  return [
    '# Side branch stub (written by trunk.mjs; edit the canonical file, never this one)',
    `@${rel}`,
    '',
    a + root + b + root + c + root + d,
    '',
  ].join('\n');
}

/**
 * True when line is the stub's fourth line with every root written as one other, non-empty string: the umbrella moved.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} line
 */
function isMovedLine4(ctx, key, line) {
  const [a, b, c, d] = stubLine4Parts(ctx, key);
  if (!line.startsWith(a) || !line.endsWith(d) || line.length < a.length + d.length) return false;
  const middle = line.slice(a.length, line.length - d.length);
  const size = (middle.length - b.length - c.length) / 3;
  if (!Number.isInteger(size) || size <= 0) return false;
  const root = middle.slice(0, size);
  return middle === root + b + root + c + root;
}

/**
 * What is at <spot>/CLAUDE.md of that repo's side worktree: absent; stub (the bytes stubText gives); stale-stub (those
 * bytes with another root, after the umbrella moved); foreign (anything else: an edited stub, a copy, a link), which
 * nothing may overwrite or remove.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @returns {'absent'|'stub'|'stale-stub'|'foreign'}
 */
export function stubState(ctx, key, name) {
  const p = stubPath(ctx, key, name);
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return 'absent';
  }
  if (!st.isFile()) return 'foreign';
  const text = readText(p);
  const want = stubText(ctx, key, name);
  if (text === want) return 'stub';
  return text !== null && isMovedStub(ctx, key, text, want) ? 'stale-stub' : 'foreign';
}

/**
 * True when text is exactly four lines, the first three those of want and the fourth that of an umbrella moved.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} text
 * @param {string} want
 */
function isMovedStub(ctx, key, text, want) {
  if (!text.endsWith('\n')) return false;
  const got = text.slice(0, -1).split('\n');
  const head = want.split('\n');
  return got.length === 4 && got.slice(0, 3).every((line, i) => line === head[i]) && isMovedLine4(ctx, key, got[3]);
}

/**
 * The docs entries an umbrella side folder must not hold (docs live only in the umbrella main checkout): each of docs
 * and CONTEXT.md that is there, a link included.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {{entry: 'docs'|'CONTEXT.md', path: string}[]}
 */
export function sideFolderFaults(ctx, name) {
  const side = path.join(ctx.root, '.worktrees', name);
  /** @type {('docs'|'CONTEXT.md')[]} */
  const entries = ['docs', 'CONTEXT.md'];
  return entries.map((entry) => ({ entry, path: path.join(side, entry) })).filter((fault) => isThere(fault.path));
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} name
 * @param {GitCache} [cache]
 */
export async function hasBranch(ctx, repo, name, cache) {
  return (await git(ctx, repo, ['show-ref', '--verify', '-q', `refs/heads/${name}`], { stderr: 'pass', cache })).code === 0;
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} a
 * @param {string} b
 * @param {GitCache} [cache]
 * @returns {Promise<boolean>} true when commit a is an ancestor of b (or b itself)
 */
export async function isAncestor(ctx, repo, a, b, cache) {
  return (await git(ctx, repo, ['merge-base', '--is-ancestor', a, b], { stderr: 'pass', cache })).code === 0;
}

/**
 * @param {string} word
 * @param {string} words space-separated
 */
export function inWords(word, words) {
  return ` ${words} `.includes(` ${word} `);
}

/**
 * A session left in a side folder keeps writing to its old path after tidy removes it, and an open run there would
 * nest a side inside a side.
 * @param {Ctx} ctx
 */
export function refusePlace(ctx) {
  const cwd = currentFolder();
  if (cwd === null) {
    out(ctx.io, `Refused: run it from the root — the current folder is gone. Run it again from ${show(ctx.root)}`);
    throw new TrunkExit(2);
  }
  if (!isUnder(cwd, path.join(ctx.root, '.worktrees'))) return;
  out(ctx.io, `Refused: run it from the root — the current folder ${show(cwd)} is under a side branch folder. Run it again from ${show(ctx.root)}`);
  throw new TrunkExit(2);
}

/** @returns {string|null} the current folder, or null once it was removed (a side folder tidy took) */
function currentFolder() {
  try {
    return process.cwd();
  } catch (e) {
    if ((/** @type {{code?: unknown}} */ (e))?.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * The lock order is always trunk.mjs, then heavy.mjs: wrapped the other way, two merges wait on each other.
 * @param {Ctx} ctx
 */
export function refuseHeavy(ctx) {
  if (process.env.HEAVY_SH_HELD === undefined) return;
  out(ctx.io, "Refused: trunk.mjs is never wrapped in heavy.mjs — trunk.mjs wraps each repo's install · verify · check in heavy.mjs");
  throw new TrunkExit(2);
}

/**
 * Takes the one lock of open, merge and tidy for what, or prints why not and ends the run (exit 2). Its release is
 * registered first, so a run stopped while it breaks a stale lock frees the break dir too.
 * @param {Ctx} ctx
 * @param {string} what
 */
export function takeLockOrRefuse(ctx, what) {
  const ops = realOps();
  onExit(ctx.io, () => lockRelease(ctx.stateDir, ops));
  const r = lockTake(ctx.stateDir, what, ops);
  if (r.ok) return;
  out(ctx.io, r.line);
  throw new TrunkExit(2);
}

/**
 * Every regular *.md file below dir, dot names included, links not followed.
 * @param {string} dir
 * @returns {string[]}
 */
function mdFilesUnder(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) return mdFilesUnder(p);
    return entry.isFile() && entry.name.endsWith('.md') ? [p] : [];
  });
}

/**
 * Plans: docs/plans/*.md but the handoff and the status board, then every .md under docs/archive/.
 * @param {Ctx} ctx
 * @returns {string[]}
 */
export function planFiles(ctx) {
  const plans = path.join(ctx.root, 'docs', 'plans');
  const current = namesIn(plans)
    .filter((name) => name.endsWith('.md') && name !== 'handoff.md' && name !== 'status.md')
    .map((name) => path.join(plans, name))
    .filter(isFile);
  const archived = mdFilesUnder(path.join(ctx.root, 'docs', 'archive'))
    .map((file) => ({ file, key: posixKey(ctx.root, file) }))
    .sort((a, b) => byteCompare(a.key, b.key))
    .map(({ file }) => file);
  return [...current, ...archived];
}

/**
 * The first lines of a plan, where its head lives; none when it cannot be read.
 * @param {string} plan
 */
function headOf(plan) {
  return lines(readText(plan) ?? '').slice(0, HEAD_LINES);
}

/**
 * Each plan whose head holds a side line '> Side branch: <name> · ...', with that name.
 * @param {Ctx} ctx
 * @returns {{name: string, file: string}[]}
 */
export function planSides(ctx) {
  return planFiles(ctx).flatMap((file) => {
    const line = headOf(file).find((l) => SIDE_LINE.test(l));
    if (line === undefined) return [];
    const rest = line.replace(/^>? ?Side branch: */, '');
    const cut = rest.indexOf(' · ');
    return [{ name: (cut === -1 ? rest : rest.slice(0, cut)).replace(/[ \t\r]+$/, ''), file }];
  });
}

/**
 * The plans of that side: one is the plan, none or two and more are refused by the callers.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {string[]}
 */
export function planFor(ctx, name) {
  return planSides(ctx).filter((side) => side.name === name).map((side) => side.file);
}

/** @param {string} s */
const rtrim = (s) => s.replace(/[ \t\r\v\f]+$/, '');

/**
 * The value after the first head line matching re, re removed.
 * @param {string[]} head
 * @param {(line: string) => boolean} match
 * @param {RegExp} re
 */
function headValue(head, match, re) {
  const line = head.find(match);
  return line === undefined ? [] : [rtrim(line.replace(re, ''))];
}

/**
 * The values of key in the first side line, one per field that starts with it.
 * @param {string[]} head
 * @param {string} key
 */
function sideFields(head, key) {
  const line = head.find((l) => SIDE_LINE.test(l));
  if (line === undefined) return [];
  return line.replace(/^>? ?/, '').split(' · ')
    .filter((field) => field.startsWith(key))
    .map((field) => field.slice(key.length).replace(/[ \t\r]+$/, ''));
}

/**
 * A field of a plan's head. state, scope and resume come from their own head lines (none or one value); side,
 * milestone, review, wait and hold are fields of the side line, one value per occurrence.
 * @param {string} plan
 * @param {'state'|'scope'|'resume'|'side'|'milestone'|'review'|'wait'|'hold'} field
 * @returns {string[]}
 */
export function planField(plan, field) {
  const head = headOf(plan);
  if (field === 'state') {
    const state = stateOf(head);
    return state === null ? [] : [state];
  }
  if (field === 'scope') return headValue(head, (l) => /^>? ?scope: /.test(l), /^>? ?scope: */);
  if (field === 'resume') return headValue(head, (l) => l.includes('Resume at:'), /^.*Resume at: */);
  if (!Object.hasOwn(SIDE_KEYS, field)) throw new Error(`planField: unknown field ${field}`);
  return sideFields(head, `${SIDE_KEYS[field]}: `);
}

/** @param {string} plan */
export function planClosed(plan) {
  return /^(done|dropped|superseded)/.test(planField(plan, 'state')[0] ?? '');
}

/**
 * Open boxes outside code blocks, counted as the docs gate counts them, so merge and the gate never disagree on whether
 * a plan is finished. A code block that never closes counts as one more: the docs gate refuses to close such a plan,
 * since the block can hide open boxes.
 * @param {string} text
 */
export function openBoxes(text) {
  const { kept, unclosed } = outsideFences(lines(text));
  return kept.filter((l) => BOX_OPEN.test(l.text)).length + (unclosed === null ? 0 : 1);
}

/**
 * That repo's hashes in the side line's Review: field: bare hashes for a single repo ('.'), <unit>@<hash> in an
 * umbrella. One is the mark; none or two and more are refused by the callers.
 * @param {string} plan
 * @param {string} key
 * @returns {string[]}
 */
export function reviewHash(plan, key) {
  const tokens = planField(plan, 'review').flatMap((value) => value.split(/[ \t]/)).filter((token) => token !== '');
  if (key === '.') return tokens.filter((token) => !token.includes('@'));
  return tokens.filter((token) => token.startsWith(`${key}@`)).map((token) => token.slice(token.indexOf('@') + 1));
}

/** @param {string|undefined} s */
const cell = (s) => (s ?? '').replace(/^[ \t]+/, '').replace(/[ \t\r]+$/, '');

/**
 * A table row's milestone; a state like 'reached (2026-11-12)' gives reached and its date.
 * @param {string[]} cells
 * @returns {Milestone}
 */
function milestoneOf(cells) {
  const status = cell(cells[3]);
  const paren = /\(.*\)/.exec(status);
  return {
    version: cell(cells[1]),
    state: paren === null ? status : cell(status.slice(0, paren.index)),
    date: paren === null ? '' : cell(paren[0].slice(1, -1)),
    name: cell(cells[2]),
    qa: cell(cells[4]),
  };
}

/**
 * The table lines (those starting with |) of the '## Milestones' section.
 * @param {string} text
 */
function milestoneLines(text) {
  let on = false;
  return lines(text).filter((line) => {
    if (!line.startsWith('## ')) return on && line.startsWith('|');
    on = /^## Milestones[ \t\r]*$/.test(line);
    return false;
  });
}

/**
 * The status board's '## Milestones' table, columns '| Milestone | Name · goal | Status | staging QA |'. null when there
 * is no board, no table, or a version cell that is not vX.Y.Z.
 * @param {Ctx} ctx
 * @returns {Milestone[]|null}
 */
export function milestones(ctx) {
  const text = readText(path.join(ctx.root, 'docs', 'plans', 'status.md'));
  if (text === null) return null;
  let head = false;
  let bad = false;
  /** @type {Milestone[]} */
  const rows = [];
  for (const line of milestoneLines(text)) {
    const cells = line.split('|');
    const version = cell(cells[1]);
    if (version === 'Milestone') head = true;
    else if (VERSION.test(version)) rows.push(milestoneOf(cells));
    else if (!/^:?-+:?$/.test(version)) bad = true;
  }
  return head && !bad ? rows : null;
}

/**
 * @param {string} v vX.Y.Z
 * @param {number} i
 */
const part = (v, i) => Number(v.replace(/^v/, '').split('.')[i]) || 0;

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true when version a comes after b
 */
function later(a, b) {
  for (let i = 0; i < 3; i += 1) if (part(a, i) !== part(b, i)) return part(a, i) > part(b, i);
  return false;
}

/**
 * The milestone check: Milestone: tbd passes (it counts as the earliest open one); a version must be in the table and
 * no later than the earliest open row; with no open row it passes.
 * @param {Ctx} ctx
 * @param {string} plan
 * @returns {string|null} why it fails, or null
 */
export function milestoneGate(ctx, plan) {
  const want = planField(plan, 'milestone')[0] ?? '';
  if (want === 'tbd') return null;
  const named = want === '' ? '(Milestone: none)' : want;
  if (!existsSync(path.join(ctx.root, 'docs', 'plans', 'status.md'))) {
    return `not in the milestone table: ${named} — no status board (docs/plans/status.md). A plan that names a milestone is checked against the status board's '## Milestones' table`;
  }
  const rows = milestones(ctx);
  if (rows === null) return `not in the milestone table: ${named} — could not read the status board's '## Milestones' table`;
  if (!rows.some((row) => row.version === want)) return `not in the milestone table: ${named}`;
  const first = rows.filter((row) => row.state === 'open').map((row) => row.version)
    .reduce((earliest, v) => (earliest === '' || later(earliest, v) ? v : earliest), '');
  if (first !== '' && later(want, first)) return `waits for the next milestone: ${want} — the earliest open milestone is ${first}`;
  return null;
}

/**
 * The repo's common git dir, or null.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {GitCache} [cache]
 */
async function commonDir(ctx, repo, cache) {
  const r = await git(ctx, repo, ['rev-parse', '--git-common-dir'], { stderr: 'drop', cache });
  return r.code === 0 && firstLine(r.out) !== '' ? path.resolve(repo, firstLine(r.out)) : null;
}

/**
 * The repo's worktree records (<common>/worktrees/<id>), each with the worktree its gitdir file names, absolute or
 * relative to the record. A gitdir another system wrote (a Windows path seen here, or the reverse) names nothing.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {GitCache} [cache]
 * @returns {Promise<{id: string, path: string, locked: boolean}[]>}
 */
async function worktreeRecords(ctx, repo, cache) {
  const common = await commonDir(ctx, repo, cache);
  if (common === null) return [];
  const base = path.join(common, 'worktrees');
  return namesIn(base).flatMap((id) => {
    const admin = path.join(base, id);
    const gitdir = firstLine(readText(path.join(admin, 'gitdir')) ?? '');
    if (gitdir === '' || isForeignAbs(gitdir)) return [];
    return [{ id, path: path.dirname(path.resolve(admin, gitdir)), locked: existsSync(path.join(admin, 'locked')) }];
  });
}

/**
 * The worktrees of `git worktree list --porcelain`, with the locked or prunable state git prints (git 2.31 and later).
 * @param {string} text
 */
function parseWorktrees(text) {
  /** @type {{path: string, branch: string, locked: boolean, prunable: boolean}[]} */
  const listed = [];
  for (const line of lines(text)) {
    const at = listed[listed.length - 1];
    if (line.startsWith('worktree ')) listed.push({ path: line.slice(9), branch: '-', locked: false, prunable: false });
    else if (at === undefined) continue;
    else if (line.startsWith('branch ')) at.branch = line.slice(7) || '-';
    else if (line.startsWith('locked')) at.locked = true;
    else if (line.startsWith('prunable')) at.prunable = true;
  }
  return listed;
}

/**
 * Each worktree of the repo: ok, locked (its record holds a locked file) or prunable (its folder is gone and it is not
 * locked), its branch (refs/heads/... or -) and its path. The states come from the records on disk too, as git before
 * 2.31 prints neither.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {GitCache} [cache]
 * @returns {Promise<Worktree[]>}
 */
export async function wtList(ctx, repo, cache) {
  const r = await git(ctx, repo, ['worktree', 'list', '--porcelain'], { stderr: 'drop', cache });
  const listed = parseWorktrees(r.out);
  const records = listed.length > 1 ? await worktreeRecords(ctx, repo, cache) : [];
  return listed.map((wt) => {
    const locked = wt.locked || records.some((rec) => rec.locked && samePath(rec.path, wt.path));
    /** @type {WtState} */
    const state = locked ? 'locked' : wt.prunable || !existsSync(wt.path) ? 'prunable' : 'ok';
    return { state, branch: wt.branch, path: wt.path };
  });
}

/**
 * The id of the record (<common>/worktrees/<id>) that names that worktree, also when its folder is gone; null for none.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} worktree
 * @param {GitCache} [cache]
 * @returns {Promise<string|null>}
 */
export async function wtId(ctx, repo, worktree, cache) {
  const found = (await worktreeRecords(ctx, repo, cache)).find((rec) => samePath(rec.path, worktree));
  return found === undefined ? null : found.id;
}

/**
 * The state of that repo's side: side (marker and a live worktree at the side spot), half-made (marker, no worktree),
 * prunable (marker, only a prunable worktree record), no-marker, bad-marker (the start hash is not an ancestor of both
 * the branch and main), elsewhere (worktree outside the spot), locked (locked worktree), none (no such branch).
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<SideState>}
 */
export async function sideState(ctx, key, name, cache) {
  const repo = repoDir(ctx, key);
  if (!(await hasBranch(ctx, repo, name, cache))) return 'none';
  const mark = firstLine((await git(ctx, repo, ['config', '--get', `branch.${name}.trunk`], { stderr: 'pass', cache })).out);
  if (mark === '') return 'no-marker';
  const start = await git(ctx, repo, ['rev-parse', '-q', '--verify', `${mark}^{commit}`], { stderr: 'pass', cache });
  const hash = firstLine(start.out);
  if (start.code !== 0 || !(await isAncestor(ctx, repo, hash, `refs/heads/${name}`, cache))
    || !(await isAncestor(ctx, repo, hash, 'refs/heads/main', cache))) return 'bad-marker';
  const wt = (await wtList(ctx, repo, cache)).find((w) => w.branch === `refs/heads/${name}`);
  if (wt === undefined) return 'half-made';
  if (wt.state !== 'ok') return wt.state;
  return samePath(wt.path, spot(ctx, key, name)) ? 'side' : 'elsewhere';
}

/**
 * Each operation in progress in that worktree.
 * @param {Ctx} ctx
 * @param {string} worktree
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function inProgress(ctx, worktree, cache) {
  const r = await git(ctx, worktree, ['rev-parse', ...IN_PROGRESS.flatMap((item) => ['--git-path', item])], { stderr: 'drop', cache });
  const found = lines(r.out);
  return IN_PROGRESS.filter((item, i) => (found[i] ?? '') !== '' && existsSync(path.resolve(worktree, found[i])));
}

/**
 * A stash list line '<hash> <subject>' as its hash and subject.
 * @param {string} line
 */
function stashOf(line) {
  const text = line.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
  const cut = text.search(/[ \t]/);
  return cut === -1 ? { hash: text, subject: '' } : { hash: text.slice(0, cut), subject: text.slice(cut).replace(/^[ \t]+/, '') };
}

/**
 * The stash conditions of a worktree: stash:<subject> for a stash of this branch, loose-stash:<hash> for one no branch
 * owns ('(no branch)' or autostash, which blocks every side of the repo).
 * @param {Ctx} ctx
 * @param {string} worktree
 * @param {string} name
 * @param {GitCache} [cache]
 */
async function stashFaults(ctx, worktree, name, cache) {
  const r = await git(ctx, worktree, ['stash', 'list', '--format=%H %gs'], { stderr: 'drop', cache });
  return lines(r.out).map(stashOf).flatMap(({ hash, subject }) => {
    if (subject.startsWith(`On ${name}: `) || subject.startsWith(`WIP on ${name}: `)) return [`stash:${subject}`];
    const loose = subject.startsWith('On (no branch): ') || subject.startsWith('WIP on (no branch): ') || subject === 'autostash';
    return loose ? [`loose-stash:${hash}`] : [];
  });
}

/**
 * Each side worktree condition it breaks: head (HEAD is not refs/heads/<name>), op:<item> (in progress), dirty (status
 * shows anything; the flags override user config that hides untracked files), and the stash conditions.
 * @param {Ctx} ctx
 * @param {string} worktree
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function wtFaults(ctx, worktree, name, cache) {
  const faults = [];
  const head = await git(ctx, worktree, ['symbolic-ref', '-q', 'HEAD'], { stderr: 'pass', cache });
  if (firstLine(head.out) !== `refs/heads/${name}`) faults.push('head');
  for (const item of await inProgress(ctx, worktree, cache)) faults.push(`op:${item}`);
  const status = await git(ctx, worktree, ['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'], { stderr: 'drop', cache });
  if (status.code !== 0 || status.out !== '') faults.push('dirty');
  return [...faults, ...(await stashFaults(ctx, worktree, name, cache))];
}

/**
 * Commits of that worktree's HEAD reflog that no branch reflog ever held and no ref holds now: work made on a detached
 * HEAD and left. The worktree's removal drops them with its reflog. Entries whose message starts with rebase are a
 * rebase's intermediates and do not count.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} id
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function reflogOrphans(ctx, repo, id, cache) {
  const reflog = await git(ctx, repo, ['reflog', 'show', '--format=%H %gs', `worktrees/${id}/HEAD`], { stderr: 'drop', cache });
  const entries = lines(reflog.out).map((line) => line.split(/[ \t]+/).filter((word) => word !== ''));
  const hashes = [...new Set(entries.filter((w) => w.length > 0 && !(w[1] ?? '').startsWith('rebase')).map((w) => w[0]))];
  if (hashes.length === 0) return [];
  const types = await git(ctx, repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { stderr: 'pass', input: `${hashes.join('\n')}\n`, cache });
  const commits = lines(types.out).map((line) => line.split(' ')).filter((w) => w[1] === 'commit').map((w) => w[0]);
  if (commits.length === 0) return [];
  const branches = lines((await git(ctx, repo, ['for-each-ref', '--format=%(refname)', 'refs/heads/'], { stderr: 'pass', cache })).out);
  const seen = branches.length === 0 ? [] : lines((await git(ctx, repo, ['log', '-g', '--format=%H', ...branches], { stderr: 'drop', cache })).out);
  const loose = new Set(lines((await git(ctx, repo, ['rev-list', ...commits, '--not', '--all'], { stderr: 'drop', cache })).out));
  const held = new Set(seen);
  return commits.filter((c) => c !== '' && !held.has(c) && loose.has(c));
}

/**
 * The keys of the merge record (lines '<key> <old main> <temp tip>') whose main holds that temp tip: the repos already
 * raised.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function recRaised(ctx, name, cache) {
  const text = readText(path.join(ctx.stateDir, `merge-${name}.rec`));
  const raised = [];
  for (const line of lines(text ?? '')) {
    const [key = '', , tip = ''] = line.replace(/^[ \t]+/, '').split(/[ \t]+/);
    if (tip === '') continue;
    const r = await git(ctx, repoDir(ctx, key), ['merge-base', '--is-ancestor', tip, 'refs/heads/main'], { stderr: 'drop', cache });
    if (r.code === 0) raised.push(key);
  }
  return raised;
}

/**
 * Main's first-parent commits titled 'chore(trunk): merge <name>', newest first.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @returns {Promise<string[]>}
 */
export async function mergeCommits(ctx, key, name) {
  const r = await git(ctx, repoDir(ctx, key), ['log', '--first-parent', '--format=%H %s', 'refs/heads/main'], { stderr: 'drop' });
  return lines(r.out).flatMap((line) => {
    const cut = line.indexOf(' ');
    return cut !== -1 && line.slice(cut + 1) === `chore(trunk): merge ${name}` ? [line.slice(0, cut)] : [];
  });
}

/**
 * The count of side commits not on main, as git prints it; '' when git cannot count them.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @param {GitCache} [cache]
 */
export async function ahead(ctx, key, name, cache) {
  return firstLine((await git(ctx, repoDir(ctx, key), ['rev-list', '--count', `refs/heads/${name}`, '^refs/heads/main'], { stderr: 'drop', cache })).out);
}

/**
 * True when p lies below tmpRoot. A link is judged by its parent, so the link itself, not what it points to, is the
 * thing below tmpRoot (and the thing removed).
 * @param {Ctx} ctx
 * @param {string} p
 */
function isTemp(ctx, p) {
  if (lstatSync(p).isSymbolicLink()) return isUnder(path.dirname(p), ctx.tmpRoot);
  return isUnder(p, ctx.tmpRoot) && !samePath(p, ctx.tmpRoot);
}

/**
 * Removes a temp worktree (detached ones too) by path, only below tmpRoot, then each repo's records below tmpRoot whose
 * folder is gone. Never git worktree prune: it would also drop the record of a side folder deleted by hand, and with
 * it the HEAD reflog that open reads for commits left on a detached HEAD.
 * @param {Ctx} ctx
 * @param {string} p
 * @returns {Promise<{ok: true} | {ok: false, line: string}>}
 */
export async function tmpRemove(ctx, p) {
  if (isThere(p)) {
    if (!isTemp(ctx, p)) return { ok: false, line: `Temp removal refused: ${show(p)} is not under ${show(ctx.tmpRoot)}` };
    for (const repo of ctx.repos) await git(ctx, repo, ['worktree', 'unlock', p], { stderr: 'drop' });
    try {
      rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      return {
        ok: false,
        line: `Stop: .: temp removal failed — ${show(p)}: a process still holds a file there (a dev server or browser left by a killed merge?). Close it, then run again`,
      };
    }
  }
  await dropGoneTempRecords(ctx);
  return { ok: true };
}

/**
 * Each repo's worktree records below tmpRoot whose folder is gone. Such a record goes alone with worktree remove; a
 * locked one has to be unlocked first.
 * @param {Ctx} ctx
 */
async function dropGoneTempRecords(ctx) {
  for (const repo of ctx.repos) {
    for (const wt of await wtList(ctx, repo)) {
      if (!isUnder(wt.path, ctx.tmpRoot) || samePath(wt.path, ctx.tmpRoot) || existsSync(wt.path)) continue;
      if (wt.state === 'locked') await git(ctx, repo, ['worktree', 'unlock', wt.path], { stderr: 'drop' });
      await git(ctx, repo, ['worktree', 'remove', wt.path], { stderr: 'drop' });
    }
  }
}
