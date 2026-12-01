// @ts-check
// trunk's scans for the map: every side branch with its class, mark, milestone, left-out count and flags, the ledger
// ids of a plan, stale facts, releases by day and suspect commits on main; and the ledger commands, which print the
// ledger's open rows and the next free id. Read only: it changes no repo. The git calls of one scan share a cache, and
// what every side needs of a repo (its branches, main's merge commits, stashes, worktrees, side markers) is read once
// per repo. Importing it runs nothing.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { byteCompare, lines } from '../text.mjs';
import { git, zSplit } from './git.mjs';
import { TrunkExit, out } from './io.mjs';
import { isForeignAbs, posixKey, samePath, show } from './paths.mjs';
import {
  ahead, firstLine, isDir, isFile, isThere, milestones, openBoxes, planField, planSides, readText, recRaised,
  reflogOrphans, repoDir, sideState, spot, wtId, wtList,
} from './core.mjs';

// The ids the ledger template defines.
const LEDGER_ID = /(DEF|UX|REQ|SEC|DEBT)-[0-9]+/;
const LEDGER_ROW = new RegExp(`^\\| ${LEDGER_ID.source} `);
// A row of any id whose last cell starts with a state that is not closed. The lines are split already, so . matches any
// character there, a pasted line separator or a stray CR mid-row too.
const OPEN_ROW = /^\| [A-Z]+-[0-9]+ .*\| (open|active|verifying|on hold)[^|]*\|$/s;
const VERSION = /^v[0-9]+\.[0-9]+\.[0-9]+$/;
const MERGE_TITLE = 'chore(trunk): merge ';
const CHECKED = /Checked: ([0-9]{4}-[0-9]{2}-[0-9]{2})/;
const LOOSE_STASH = /^(On|WIP on) \(no branch\): /;
const CODE_PATH = /^(docs\/|CLAUDE\.md$|CONTEXT\.md$)/;

/** @typedef {import('./core.mjs').Ctx} Ctx */
/** @typedef {import('./core.mjs').Worktree} Worktree */
/** @typedef {import('./git.mjs').GitResult} GitResult */
/** A milestone table row; an empty cell is '-'. @typedef {{version: string, state: string, date: string, name: string, qa: string}} MsRow */
/**
 * The milestone table. ok: 0 no status board, 1 read, 2 unreadable. first: the earliest open version; current: this
 * milestone (first, or the version after the highest when none is open); '' for none.
 * @typedef {{ok: 0|1|2, rows: MsRow[], first: string, current: string}} MsScan
 */
/**
 * What a scan reads of one repo, once: its branches (short names, in ref order), main's first-parent merge commits by
 * side name (newest first), its stash subjects, its worktrees, its side markers by branch name, and the gitdir lines
 * of its worktree records that another system's git wrote.
 * @typedef {{key: string, repo: string, branches: string[], merges: Map<string, string[]>, stashes: string[],
 *   worktrees: Worktree[], markers: Map<string, string>, foreign: string[]}} RepoTable
 */
/** @typedef {'default'|'gray'|'orange'|'green'|'dropped'} SideClass */
/** @typedef {'open'|'done'|'drop'|'noplan'} Life */
/**
 * One side. ms: a version, tbd, tbd→<version> or '-'; plan: the plan's path or ''; start: YYYY-MM-DD or '-'.
 * @typedef {{name: string, cls: SideClass, mark: string, ms: string, plan: string, repos: string[], missing: number,
 *   flags: string[], start: string}} SideRow
 */
/**
 * One scan: the git cache its commands share, the milestone table, the plans that name a side, each repo's table,
 * the sides, and the warnings of the short view.
 * @typedef {{cache: Map<string, GitResult>, ms: MsScan, plans: {name: string, file: string}[], repos: RepoTable[],
 *   sides: SideRow[], warnings: string[]}} Scan
 */
/** @typedef {{key: string, worktree: string, commits: string[]}} DetailRepo */
/** @typedef {{repos: DetailRepo[], ledger: {id: string, state: string}[]}} Detail */

/** @param {string} s */
const dash = (s) => (s === '' ? '-' : s);

/** @returns {string} TRUNK_TODAY, or today's local date as YYYY-MM-DD */
export function trunkToday() {
  const set = process.env.TRUNK_TODAY;
  if (set) return set;
  const now = new Date();
  /** @param {number} n */
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * One number that orders versions.
 * @param {string} v vX.Y.Z
 */
export function verKey(v) {
  const [a = '', b = '', c = ''] = v.replace(/^v/, '').split('.');
  return (Number(a) || 0) * 1000000 + (Number(b) || 0) * 1000 + (Number(c) || 0);
}

/**
 * The version after the table's highest one: vX.(Y+1).0.
 * @param {MsRow[]} rows
 */
function nextVersion(rows) {
  let top = 0;
  let last = '';
  for (const row of rows) {
    if (verKey(row.version) > top) {
      top = verKey(row.version);
      last = row.version;
    }
  }
  const [major = '', minor = ''] = last.slice(1).split('.');
  return `v${major}.${(Number(minor) || 0) + 1}.0`;
}

/**
 * @param {MsRow[]} rows
 * @returns {string} the earliest open version, or ''
 */
function earliestOpen(rows) {
  let first = '';
  for (const row of rows) if (row.state === 'open' && (first === '' || verKey(row.version) < verKey(first))) first = row.version;
  return first;
}

/**
 * The status board's milestone table, read for the map.
 * @param {Ctx} ctx
 * @returns {MsScan}
 */
export function msScan(ctx) {
  if (!isFile(path.join(ctx.root, 'docs', 'plans', 'status.md'))) return { ok: 0, rows: [], first: '', current: '' };
  const table = milestones(ctx);
  if (table === null) return { ok: 2, rows: [], first: '', current: '' };
  const rows = table.map((m) => ({ version: dash(m.version), state: dash(m.state), date: dash(m.date), name: dash(m.name), qa: dash(m.qa) }));
  if (rows.length === 0) return { ok: 1, rows, first: '', current: '' };
  const first = earliestOpen(rows);
  return { ok: 1, rows, first, current: first === '' ? nextVersion(rows) : first };
}

/**
 * True when the worktree is the side spot of that name in that repo.
 * @param {Ctx} ctx
 * @param {string} p
 * @param {string} key
 * @param {string} name
 */
export function atSpot(ctx, p, key, name) {
  return samePath(p, spot(ctx, key, name));
}

/**
 * @param {string} subject a stash subject
 * @param {string} name
 */
const ownsStash = (subject, name) => subject.startsWith(`On ${name}: `) || subject.startsWith(`WIP on ${name}: `);

/**
 * True when status shows anything in that worktree, untracked files included.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} wt
 */
async function isDirty(ctx, scan, wt) {
  const r = await git(ctx, wt, ['status', '--porcelain', '-z', '--untracked-files=all'], { stderr: 'drop', cache: scan.cache });
  return r.out !== '';
}

/**
 * What one worktree at the side spot would lose: commits only it holds when detached, commits its HEAD reflog alone
 * holds when on a branch, and one for a dirty tree when dirty is true.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {RepoTable} table
 * @param {Worktree} wt
 * @param {boolean} dirty
 */
async function spotMissing(ctx, scan, table, wt, dirty) {
  let n = 0;
  if (wt.branch === '-') {
    if (!isDir(wt.path)) return 0;
    const r = await git(ctx, wt.path, ['rev-list', '--count', 'HEAD', '--not', '--branches'], { stderr: 'drop', cache: scan.cache });
    n += Number(firstLine(r.out)) || 0;
  } else {
    const id = await wtId(ctx, table.repo, wt.path, scan.cache);
    if (id !== null) n += (await reflogOrphans(ctx, table.repo, id, scan.cache)).length;
  }
  if (dirty && isDir(wt.path) && (await isDirty(ctx, scan, wt.path))) n += 1;
  return n;
}

/**
 * True when that foreign gitdir line names the side spot as the other system spells it.
 * @param {Ctx} ctx
 * @param {string} gitdir
 * @param {string} key
 * @param {string} name
 */
function namesSpot(ctx, gitdir, key, name) {
  const worktree = gitdir.replaceAll('\\', '/').replace(/\/+$/, '').replace(/\/\.git$/, '');
  return worktree.endsWith(`/${posixKey(ctx.root, spot(ctx, key, name))}`);
}

/**
 * Adds the warning of that repo, once, when another system's git wrote the record of the side spot: its commits
 * cannot be counted from here.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {RepoTable} table
 * @param {string} name
 */
function warnForeign(ctx, scan, table, name) {
  if (!table.foreign.some((gitdir) => namesSpot(ctx, gitdir, table.key, name))) return;
  const line = `Warning: worktree records of ${show(table.repo)} were made by another git (Windows vs WSL): use one side per repo`;
  if (!scan.warnings.includes(line)) scan.warnings.push(line);
}

/**
 * What the side would lose, summed over the repos: commits not on main, stashes of the branch, commits only a
 * detached worktree at its spot holds, commits a worktree left on a detached HEAD and, with dirty, a dirty worktree.
 * Stashes no branch owns are counted per repo elsewhere (looseStashes).
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @param {boolean} dirty
 */
export async function sideMissing(ctx, scan, name, dirty) {
  let n = 0;
  for (const table of scan.repos) {
    if (scanHas(table, name)) n += Number(await ahead(ctx, table.key, name, scan.cache)) || 0;
    n += table.stashes.filter((subject) => ownsStash(subject, name)).length;
    for (const wt of table.worktrees) {
      if (atSpot(ctx, wt.path, table.key, name)) n += await spotMissing(ctx, scan, table, wt, dirty);
    }
    warnForeign(ctx, scan, table, name);
  }
  return n;
}

/**
 * Each repo holding stashes no branch owns ('(no branch)' and autostash), with their count.
 * @param {Scan} scan
 * @returns {{key: string, count: number}[]}
 */
export function looseStashes(scan) {
  return scan.repos
    .map((table) => ({ key: table.key, count: table.stashes.filter((s) => LOOSE_STASH.test(s) || s === 'autostash').length }))
    .filter((row) => row.count > 0);
}

/**
 * The date of the oldest line of the branch reflog, or ''.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {RepoTable} table
 * @param {string} name
 */
async function reflogStart(ctx, scan, table, name) {
  const r = await git(ctx, table.repo, ['reflog', 'show', '--date=short', '--format=%gd', `refs/heads/${name}`], { stderr: 'drop', cache: scan.cache });
  const m = /^.*@\{(.*)\}$/.exec(lines(r.out).pop() ?? '');
  return m === null ? '' : m[1];
}

/**
 * The commit date of the side marker's commit, or ''.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {RepoTable} table
 * @param {string} name
 */
async function markDate(ctx, scan, table, name) {
  const mark = table.markers.get(name) ?? '';
  if (mark === '') return '';
  const r = await git(ctx, table.repo, ['show', '-s', '--format=%cd', '--date=short', `${mark}^{commit}`], { stderr: 'drop', cache: scan.cache });
  return firstLine(r.out);
}

/**
 * The earliest start date over the repos: the oldest line of the branch reflog, else the date of the side marker's
 * commit; '-' without a branch.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
export async function sideStart(ctx, scan, name) {
  let best = '';
  for (const table of scan.repos) {
    if (!scanHas(table, name)) continue;
    let d = await reflogStart(ctx, scan, table, name);
    if (d === '') d = await markDate(ctx, scan, table, name);
    if (d !== '' && (best === '' || byteCompare(d, best) < 0)) best = d;
  }
  return dash(best);
}

/**
 * Main's first-parent commits titled 'chore(trunk): merge <name>', by name, newest first.
 * @param {string} log lines '<hash> <subject>'
 */
function mergesByName(log) {
  /** @type {Map<string, string[]>} */
  const merges = new Map();
  for (const line of lines(log)) {
    const cut = line.indexOf(' ');
    const subject = cut === -1 ? '' : line.slice(cut + 1);
    if (!subject.startsWith(MERGE_TITLE)) continue;
    const name = subject.slice(MERGE_TITLE.length);
    merges.set(name, [...(merges.get(name) ?? []), line.slice(0, cut)]);
  }
  return merges;
}

/**
 * The side markers (branch.<name>.trunk) of a repo, by branch name; the last value of a key wins, as git config --get
 * reads it.
 * @param {Ctx} ctx
 * @param {Map<string, GitResult>} cache
 * @param {string} repo
 */
async function markersOf(ctx, cache, repo) {
  const r = await git(ctx, repo, ['config', '--get-regexp', '^branch\\..*\\.trunk$'], { stderr: 'drop', cache });
  /** @type {Map<string, string>} */
  const markers = new Map();
  for (const line of lines(r.out)) {
    const cut = line.indexOf(' ');
    const key = cut === -1 ? line : line.slice(0, cut);
    markers.set(key.slice('branch.'.length, -'.trunk'.length), cut === -1 ? '' : line.slice(cut + 1));
  }
  return markers;
}

/**
 * The gitdir lines of the repo's worktree records that another system's git wrote.
 * @param {Ctx} ctx
 * @param {Map<string, GitResult>} cache
 * @param {string} repo
 */
async function foreignRecords(ctx, cache, repo) {
  const r = await git(ctx, repo, ['rev-parse', '--git-common-dir'], { stderr: 'drop', cache });
  if (r.code !== 0 || firstLine(r.out) === '') return [];
  const base = path.join(path.resolve(repo, firstLine(r.out)), 'worktrees');
  let ids;
  try {
    ids = readdirSync(base).sort(byteCompare);
  } catch {
    return [];
  }
  return ids.map((id) => firstLine(readText(path.join(base, id, 'gitdir')) ?? '')).filter((gitdir) => gitdir !== '' && isForeignAbs(gitdir));
}

/**
 * What the scan reads of one repo, once.
 * @param {Ctx} ctx
 * @param {Map<string, GitResult>} cache
 * @param {string} key
 * @returns {Promise<RepoTable>}
 */
async function repoTable(ctx, cache, key) {
  const repo = repoDir(ctx, key);
  const refs = await git(ctx, repo, ['for-each-ref', '--format=%(refname)', 'refs/heads/'], { stderr: 'pass', cache });
  const log = await git(ctx, repo, ['log', '--first-parent', '--format=%H %s', 'refs/heads/main'], { stderr: 'drop', cache });
  const stash = await git(ctx, repo, ['stash', 'list', '--format=%gs'], { stderr: 'drop', cache });
  const worktrees = await wtList(ctx, repo, cache);
  return {
    key,
    repo,
    branches: lines(refs.out).filter((ref) => ref.startsWith('refs/heads/')).map((ref) => ref.slice('refs/heads/'.length)),
    merges: mergesByName(log.out),
    stashes: lines(stash.out),
    worktrees,
    markers: await markersOf(ctx, cache, repo),
    foreign: worktrees.length > 1 ? await foreignRecords(ctx, cache, repo) : [],
  };
}

/**
 * What every side needs, read once per scan so that its cost does not grow with the plans times main's history (the
 * short view runs at every session start): the plans that name a side, and each repo's table.
 * @param {Ctx} ctx
 * @param {Map<string, GitResult>} cache
 */
export async function scanTables(ctx, cache) {
  const repos = [];
  for (const key of ctx.keys) repos.push(await repoTable(ctx, cache, key));
  return { plans: planSides(ctx), repos };
}

/**
 * @param {RepoTable} table
 * @param {string} name
 */
export function scanHas(table, name) {
  return table.branches.includes(name);
}

/**
 * @param {RepoTable} table
 * @param {string} name
 */
export function scanMerged(table, name) {
  return table.merges.has(name);
}

/**
 * The side's merge commits in that repo, newest first.
 * @param {RepoTable} table
 * @param {string} name
 */
export function scanMerges(table, name) {
  return table.merges.get(name) ?? [];
}

/**
 * True when some repo holds a stash of the branch, a worktree record at the side spot, or anything at that path. A
 * closed side without its branch and without these has nothing left out and no flag of a branch, so scanOne takes it
 * the short way.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
export function scanTraces(ctx, scan, name) {
  return scan.repos.some((table) => {
    const at = spot(ctx, table.key, name);
    return table.stashes.some((subject) => ownsStash(subject, name)) || isThere(at)
      || table.worktrees.some((wt) => samePath(wt.path, at));
  });
}

/**
 * @param {string} tag vX.Y.Z
 * @returns {boolean} true for a release between milestones (Z of 1 and more)
 */
function isPatch(tag) {
  return VERSION.test(tag) && (Number(tag.split('.')[2]) || 0) >= 1;
}

/**
 * The earliest vX.Y.Z tag (Z of 1 and more), of any repo, that holds a merge commit of the side; '' for none.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
export async function shippedTag(ctx, scan, name) {
  /** @type {string[]} */
  const tags = [];
  for (const table of scan.repos) {
    for (const hash of scanMerges(table, name)) {
      const r = await git(ctx, table.repo, ['tag', '--contains', hash, '--list', 'v*'], { stderr: 'drop', cache: scan.cache });
      tags.push(...lines(r.out).filter(isPatch));
    }
  }
  const ordered = tags
    .map((tag) => ({ tag, key: verKey(tag), line: `${verKey(tag)}\t${tag}` }))
    .sort((a, b) => a.key - b.key || byteCompare(a.line, b.line));
  return ordered.length === 0 ? '' : ordered[0].tag;
}

/**
 * True when the commit changes something outside docs/, CLAUDE.md and CONTEXT.md.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} repo
 * @param {string} hash
 */
async function touchesCode(ctx, scan, repo, hash) {
  const r = await git(ctx, repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '-z', hash], { stderr: 'pass', cache: scan.cache });
  return zSplit(r.out).some((file) => !CODE_PATH.test(file));
}

/**
 * The suspect commits of one repo after the side's start.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {RepoTable} table
 * @param {string} name
 * @param {string} start
 * @returns {Promise<{key: string, commit: string}[]>}
 */
async function suspectsIn(ctx, scan, table, name, start) {
  const log = await git(ctx, table.repo, ['log', '--first-parent', '--fixed-strings', `--grep=Ref: ${name}`, '-z', '--abbrev=7',
    '--format=%H%n%h%n%s%n%B', `${start}..refs/heads/main`], { stderr: 'drop', cache: scan.cache });
  const found = [];
  for (const record of zSplit(log.out)) {
    const [hash = '', short = '', subject = '', ...body] = record.split('\n');
    if (!body.includes(`Ref: ${name}`) || subject.startsWith(MERGE_TITLE)) continue;
    if (await touchesCode(ctx, scan, table.repo, hash)) found.push({ key: table.key, commit: `${short} ${subject}` });
  }
  return found;
}

/**
 * The commits that landed on main's first-parent line after the side marker, are no merge commit of trunk.mjs, change
 * something outside docs/ CLAUDE.md CONTEXT.md and carry 'Ref: <name>' in the body (side work committed on main from
 * a wrong folder), as '<short hash> <subject>' with their repo's key.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
export async function suspects(ctx, scan, name) {
  const found = [];
  for (const table of scan.repos) {
    const mark = table.markers.get(name) ?? '';
    if (mark === '') continue;
    const start = await git(ctx, table.repo, ['rev-parse', '-q', '--verify', `${mark}^{commit}`], { stderr: 'pass', cache: scan.cache });
    if (start.code === 0) found.push(...(await suspectsIn(ctx, scan, table, name, firstLine(start.out))));
  }
  return found;
}

/**
 * The names to scan: those the plans name, in byte order, then the other branches of each repo but main and the temp
 * branches.
 * @param {Scan} scan
 */
function sideNames(scan) {
  const names = [...new Set(scan.plans.map((side) => side.name))].filter((name) => name !== '').sort(byteCompare);
  /** @type {string[]} */
  const extras = [];
  for (const table of scan.repos) {
    for (const name of table.branches) {
      if (name === 'main' || name.startsWith('trunk-tmp/') || names.includes(name) || extras.includes(name)) continue;
      extras.push(name);
    }
  }
  return [...names, ...extras];
}

/**
 * One row per side: a branch without a plan only when it has something left out.
 * @param {Ctx} ctx
 * @returns {Promise<Scan>}
 */
export async function scanSides(ctx) {
  /** @type {Map<string, GitResult>} */
  const cache = new Map();
  const { plans, repos } = await scanTables(ctx, cache);
  /** @type {Scan} */
  const scan = { cache, ms: msScan(ctx), plans, repos, sides: [], warnings: [] };
  for (const name of sideNames(scan)) {
    const row = await scanOne(ctx, scan, name);
    if (row !== null) scan.sides.push(row);
  }
  return scan;
}

/**
 * @param {string} plan
 * @returns {Life}
 */
function lifeOf(plan) {
  if (plan === '') return 'noplan';
  const state = planField(plan, 'state')[0] ?? '';
  if (state.startsWith('done')) return 'done';
  return state.startsWith('dropped') || state.startsWith('superseded') ? 'drop' : 'open';
}

/**
 * @param {string} plan
 * @param {'wait'|'hold'|'milestone'} field
 */
const firstField = (plan, field) => planField(plan, field)[0] ?? '';

/**
 * The class of a side; null for a branch without a plan that has nothing left out (no row).
 * @param {Life} life
 * @param {string} plan
 * @param {number} missing
 * @returns {SideClass|null}
 */
function classOf(life, plan, missing) {
  if (life === 'open') return firstField(plan, 'wait') !== '' || firstField(plan, 'hold') !== '' ? 'gray' : 'default';
  if (life === 'noplan') return missing > 0 ? 'orange' : null;
  if (missing > 0) return 'orange';
  return life === 'done' ? 'green' : 'dropped';
}

/**
 * The milestone cell (a version, tbd counted as this milestone and shown tbd→<version>, or '-') and the version it
 * stands for ('' for none).
 * @param {MsScan} ms
 * @param {string} plan
 */
function milestoneOf(ms, plan) {
  const want = plan === '' ? '' : firstField(plan, 'milestone');
  if (want === 'tbd') return { cell: ms.current === '' ? 'tbd' : `tbd→${ms.current}`, version: ms.current };
  return { cell: dash(want), version: want };
}

/**
 * True when that milestone comes after the earliest open one. A milestone missing from the table is the merge's
 * business, not the map's.
 * @param {MsScan} ms
 * @param {string} version
 */
function waitsForNext(ms, version) {
  return version !== '' && ms.first !== '' && ms.rows.some((row) => row.version === version) && verKey(version) > verKey(ms.first);
}

/**
 * @param {SideClass} cls
 * @param {boolean} merged
 */
function markOf(cls, merged) {
  if (cls === 'green') return '✓';
  if (cls === 'gray') return '⏸';
  if (cls === 'dropped') return '-';
  return merged ? '◐' : '○';
}

/**
 * The flags of a branch of a plan's name that is no side: no marker or worktree at the side spot. With the plan open
 * and the marker set, only the worktree is missing and open finishes it.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @param {Life} life
 */
async function notSideFlags(ctx, scan, name, life) {
  const flags = [];
  for (const table of scan.repos) {
    const state = scanHas(table, name) ? await sideState(ctx, table.key, name, scan.cache) : 'none';
    if (state === 'none' || state === 'side') continue;
    flags.push((state === 'half-made' || state === 'prunable') && life === 'open' ? 'half-made' : 'not-side');
  }
  return flags;
}

/**
 * The flags a merge record raises: half merged when a repo was already raised, else an aborted merge.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
async function recordFlags(ctx, scan, name) {
  if (!isFile(path.join(ctx.stateDir, `merge-${name}.rec`))) return [];
  return [(await recRaised(ctx, name, scan.cache)).length > 0 ? 'half-merged' : 'aborted-merge'];
}

/**
 * True when a detached worktree sits at the side spot in some repo.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
function detachedAtSpot(ctx, scan, name) {
  return scan.repos.some((table) => table.worktrees.some((wt) => wt.branch === '-' && atSpot(ctx, wt.path, table.key, name)));
}

/** @typedef {{name: string, plan: string, life: Life, cls: SideClass, merged: boolean, quick: boolean, waits: boolean}} Side */

/**
 * The flags of the plan and the merge: waits for the next milestone, merged but not closed, half merged or an aborted
 * merge.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {Side} side
 */
async function planFlags(ctx, scan, { name, plan, cls, merged, waits }) {
  const flags = waits ? ['next-milestone'] : [];
  if (cls === 'default' && merged && openBoxes(readText(plan) ?? '') === 0) flags.push('merged-open');
  return [...flags, ...(await recordFlags(ctx, scan, name))];
}

/**
 * The flags of the side's commits and branches: suspect, and half made or not a side branch in a repo.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {Side} side
 * @param {boolean} detached
 */
async function branchFlags(ctx, scan, { name, plan, life, cls, quick }, detached) {
  const flags = [];
  if ((cls === 'default' || cls === 'gray') && (await suspects(ctx, scan, name)).length > 0) flags.push('suspect');
  if (plan !== '' && !detached && !quick) flags.push(...(await notSideFlags(ctx, scan, name, life)));
  return flags;
}

/**
 * The flags of a side, each once, in the order they were found.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {Side} side
 */
async function flagsOf(ctx, scan, side) {
  const { name, merged, quick } = side;
  const flags = await planFlags(ctx, scan, side);
  const detached = !quick && detachedAtSpot(ctx, scan, name);
  if (detached) flags.push('detached');
  flags.push(...(await branchFlags(ctx, scan, side, detached)));
  const tag = merged ? await shippedTag(ctx, scan, name) : '';
  if (tag !== '') flags.push(`shipped:${tag}`);
  return [...new Set(flags)];
}

/**
 * Whether the side takes the short way (a closed side with no branch, stash or worktree left anywhere), and its count
 * of commits left out (none for the short way and for an open side).
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @param {Life} life
 * @param {string[]} repos
 * @returns {Promise<{quick: boolean, missing: number}>}
 */
async function sideReach(ctx, scan, name, life, repos) {
  const quick = (life === 'done' || life === 'drop') && repos.length === 0 && !scanTraces(ctx, scan, name);
  const missing = quick || life === 'open' ? 0 : await sideMissing(ctx, scan, name, life !== 'noplan');
  return { quick, missing };
}

/**
 * That side's row; null for a branch without a plan that has nothing left out.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @returns {Promise<SideRow|null>}
 */
export async function scanOne(ctx, scan, name) {
  const plan = scan.plans.find((side) => side.name === name)?.file ?? '';
  const life = lifeOf(plan);
  const repos = scan.repos.filter((table) => scanHas(table, name)).map((table) => table.key);
  const merged = scan.repos.some((table) => scanMerged(table, name));
  const { quick, missing } = await sideReach(ctx, scan, name, life, repos);
  const found = classOf(life, plan, missing);
  if (found === null) return null;
  const ms = milestoneOf(scan.ms, plan);
  const waits = found === 'default' && waitsForNext(scan.ms, ms.version);
  const cls = waits ? 'gray' : found;
  const flags = await flagsOf(ctx, scan, { name, plan, life, cls, merged, quick, waits });
  const start = quick ? '-' : await sideStart(ctx, scan, name);
  return { name, cls, mark: markOf(cls, merged), ms: ms.cell, plan, repos, missing, flags, start };
}

/**
 * Per repo holding the branch: its worktree ('-' for none) and each commit not on main as '<short hash> <subject>';
 * then the ledger ids of the side's plan.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @returns {Promise<Detail>}
 */
export async function sideDetail(ctx, scan, name) {
  const repos = [];
  for (const table of scan.repos) {
    if (!scanHas(table, name)) continue;
    const wt = table.worktrees.filter((w) => w.branch === `refs/heads/${name}`).pop();
    const log = await git(ctx, table.repo, ['log', '--format=%h %s', `refs/heads/${name}`, '^refs/heads/main'], { stderr: 'drop', cache: scan.cache });
    repos.push({ key: table.key, worktree: wt === undefined ? '-' : wt.path, commits: lines(log.out) });
  }
  const plan = scan.plans.find((side) => side.name === name)?.file;
  return { repos, ledger: plan === undefined ? [] : ledgerIds(ctx, plan) };
}

/**
 * The ledger files: docs/ledger.md, then docs/archive/ledger-closed-*.md in byte order.
 * @param {Ctx} ctx
 */
function ledgerFiles(ctx) {
  const archive = path.join(ctx.root, 'docs', 'archive');
  let closed;
  try {
    closed = readdirSync(archive)
      .filter((n) => n.startsWith('ledger-closed-') && n.endsWith('.md') && n.length >= 'ledger-closed-.md'.length)
      .sort(byteCompare)
      .map((n) => path.join(archive, n));
  } catch {
    closed = [];
  }
  return [path.join(ctx.root, 'docs', 'ledger.md'), ...closed].filter(isFile);
}

/** @param {string|undefined} s */
const trimCell = (s) => (s ?? '').replace(/^[ \t]+/, '').replace(/[ \t\r]+$/, '');

/**
 * Each id of the plan (in the order it first appears) that has a row in the ledger, with that row's state cell. An id
 * the plan only mentions as an example has no row and is dropped.
 * @param {Ctx} ctx
 * @param {string} plan
 * @returns {{id: string, state: string}[]}
 */
export function ledgerIds(ctx, plan) {
  const files = ledgerFiles(ctx);
  if (files.length === 0) return [];
  const want = [...new Set([...(readText(plan) ?? '').matchAll(new RegExp(LEDGER_ID.source, 'g'))].map((m) => m[0]))];
  /** @type {Map<string, string>} */
  const states = new Map();
  for (const file of files) {
    for (const line of lines(readText(file) ?? '')) {
      if (!LEDGER_ROW.test(line)) continue;
      const cells = line.split('|');
      const id = trimCell(cells[1]);
      if (want.includes(id) && !states.has(id)) states.set(id, trimCell(cells[cells.length - 2]));
    }
  }
  return want.flatMap((id) => {
    const state = states.get(id);
    return state === undefined ? [] : [{ id, state }];
  });
}

/**
 * Stops the run on a file or folder the ledger commands cannot read, naming it and its fs code; a throw that is no
 * file system error propagates.
 * @param {Ctx} ctx
 * @param {string} p
 * @param {unknown} e
 * @returns {never}
 */
function cannotRead(ctx, p, e) {
  const f = /** @type {{syscall?: unknown, code?: unknown}|null|undefined} */ (e);
  if (typeof f?.syscall !== 'string' || typeof f.code !== 'string') throw e;
  out(ctx.io, `Stop: cannot read ${show(p)} (${f.code})`);
  throw new TrunkExit(1);
}

/**
 * What is at p for the ledger commands: 'file', 'dir', 'other', or null when nothing is. A path whose stat fails
 * otherwise (a folder on the way that cannot be searched) stops the run: counted as absent, its ids could be given
 * again.
 * @param {Ctx} ctx
 * @param {string} p
 * @returns {'file'|'dir'|'other'|null}
 */
function kindAt(ctx, p) {
  let st;
  try {
    st = statSync(p);
  } catch (e) {
    const code = (/** @type {{code?: unknown}} */ (e))?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    return cannotRead(ctx, p, e);
  }
  if (st.isFile()) return 'file';
  return st.isDirectory() ? 'dir' : 'other';
}

/**
 * @param {Ctx} ctx
 * @param {string} file
 * @returns {string} its UTF-8 text; a file that cannot be read stops the run
 */
function ledgerText(ctx, file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    return cannotRead(ctx, file, e);
  }
}

/**
 * trunk.mjs ledger: the open rows of docs/ledger.md in file order, then their count; no ledger stops.
 * @param {Ctx} ctx
 * @returns {number}
 */
export function cmdLedger(ctx) {
  const file = path.join(ctx.root, 'docs', 'ledger.md');
  if (kindAt(ctx, file) !== 'file') {
    out(ctx.io, 'Stop: no docs/ledger.md');
    throw new TrunkExit(1);
  }
  const rows = lines(ledgerText(ctx, file)).filter((line) => OPEN_ROW.test(line));
  for (const row of rows) out(ctx.io, row);
  out(ctx.io, `ledger: ${rows.length} open`);
  return 0;
}

/**
 * Every regular file under dir, at any depth. Links are not followed. A folder that cannot be listed stops the run.
 * @param {Ctx} ctx
 * @param {string} dir
 * @returns {string[]}
 */
function filesUnder(ctx, dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return cannotRead(ctx, dir, e);
  }
  return entries.flatMap((entry) => {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(ctx, p);
    return entry.isFile() ? [p] : [];
  });
}

/**
 * trunk.mjs ledger next <prefix>: one more than the largest <prefix>-<n> in docs/ledger.md, every file under
 * docs/archive/ and the commit bodies of every ref of the root's git and, in an umbrella, of each code repo, so an id
 * a side branch took before its ledger row exists is never given again; <prefix>-1 when there is none. A file that
 * cannot be read fails the run, and a git log that fails stops: a number counted without them may be in use.
 * @param {Ctx} ctx
 * @param {string} prefix capital letters only
 * @returns {Promise<number>}
 */
export async function cmdLedgerNext(ctx, prefix) {
  const id = new RegExp(`${prefix}-([0-9]+)`, 'g');
  const ledger = path.join(ctx.root, 'docs', 'ledger.md');
  const archive = path.join(ctx.root, 'docs', 'archive');
  const files = (kindAt(ctx, ledger) === 'file' ? [ledger] : []).concat(kindAt(ctx, archive) === 'dir' ? filesUnder(ctx, archive) : []);
  const texts = files.map((file) => ledgerText(ctx, file));
  const units = ctx.mode === 'umbrella' ? ctx.keys.map((key) => ({ key, repo: repoDir(ctx, key) })) : [];
  for (const { key, repo } of [{ key: '.', repo: ctx.root }, ...units]) {
    const r = await git(ctx, repo, ['log', '--all', '--format=%B'], { stderr: 'pass' });
    if (r.code !== 0) {
      out(ctx.io, `Stop: ${key}: git log --all failed`);
      throw new TrunkExit(1);
    }
    texts.push(r.out);
  }
  let max = 0n;
  for (const m of texts.flatMap((text) => [...text.matchAll(id)])) {
    const n = BigInt(m[1]);
    if (n > max) max = n;
  }
  out(ctx.io, `${prefix}-${max + 1n}`);
  return 0;
}

/**
 * The day number of a YYYY-MM-DD date, counted on the calendar.
 * @param {string} s
 */
function julianDay(s) {
  /** @param {string} part */
  const num = (part) => Number.parseFloat(part) || 0;
  let y = num(s.slice(0, 4));
  let m = num(s.slice(5, 7));
  const d = num(s.slice(8, 10));
  const a = Math.trunc((14 - m) / 12);
  y = y + 4800 - a;
  m = m + 12 * a - 3;
  return d + Math.trunc((153 * m + 2) / 5) + 365 * y + Math.trunc(y / 4) - Math.trunc(y / 100) + Math.trunc(y / 400) - 32045;
}

/**
 * The number of lines of the status board's '## Facts' whose 'Checked: YYYY-MM-DD' is more than 30 days before today.
 * @param {Ctx} ctx
 */
export function staleFacts(ctx) {
  const file = path.join(ctx.root, 'docs', 'plans', 'status.md');
  if (!isFile(file)) return 0;
  const today = julianDay(trunkToday());
  let on = false;
  let n = 0;
  for (const line of lines(readText(file) ?? '')) {
    if (line.startsWith('## ')) {
      on = /^## Facts[ \t\r]*$/.test(line);
      continue;
    }
    const m = on ? CHECKED.exec(line) : null;
    if (m !== null && today - julianDay(m[1]) > 30) n += 1;
  }
  return n;
}

/**
 * The releases between milestones (vX.Y.Z tags with Z of 1 and more): tags made on the same day in any repo make one
 * row, with its tags and repos, in date order.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @returns {Promise<{date: string, tags: string[], keys: string[]}[]>}
 */
export async function tagsByDay(ctx, scan) {
  const found = [];
  for (const table of scan.repos) {
    const args = ['for-each-ref', '--format=%(creatordate:short) %(refname:lstrip=2)', 'refs/tags/'];
    const r = await git(ctx, table.repo, args, { stderr: 'drop', cache: scan.cache });
    for (const line of lines(r.out)) {
      const [date = '', tag = ''] = line.split(/[ \t]+/).filter((word) => word !== '');
      if (isPatch(tag)) found.push({ date, tag, key: table.key, line: `${date}\t${tag}\t${table.key}` });
    }
  }
  found.sort((a, b) => byteCompare(a.date, b.date) || byteCompare(a.tag, b.tag) || byteCompare(a.line, b.line));
  /** @type {{date: string, tags: string[], keys: string[]}[]} */
  const days = [];
  for (const { date, tag, key } of found) {
    let day = days.find((d) => d.date === date);
    if (day === undefined) {
      day = { date, tags: [], keys: [] };
      days.push(day);
    }
    if (!day.tags.includes(tag)) day.tags.push(tag);
    if (!day.keys.includes(key)) day.keys.push(key);
  }
  return days;
}
