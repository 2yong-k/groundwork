// @ts-check
// trunk.mjs's map: the short view (no argument), status, and the HTML page (map). Everything comes from git, the
// status board's milestone table and the plan heads; no AI is involved. Importing it runs nothing.
import { accessSync, constants, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCommand } from '../proc.mjs';
import { byteCompare } from '../text.mjs';
import { git, zSplit } from './git.mjs';
import { TrunkExit, out } from './io.mjs';
import { fileUrl, posixKey, show, wslWindowsPath } from './paths.mjs';
import { captureTool } from './spawn.mjs';
import { ahead, firstLine, isFile, planClosed, planField, renameRetried, repoDir } from './core.mjs';
import {
  looseStashes, scanHas, scanSides, sideDetail, staleFacts, suspects, tagsByDay, trunkToday, verKey,
} from './scan.mjs';
import { tidyBlockers } from './tidy.mjs';

const isWin = process.platform === 'win32';
// Open sides the short view lists; the rest is '<N> more'.
const SHORT_CAP = 10;
// Suspect lines and kept closed sides the short view lists one per line; the rest is '<N> more'.
const SHORT_EACH_CAP = 3;
const DATA_LINE = '/*TRUNK_DATA*/';
/** @type {Record<string, string>} */
const FLAG_TEXT = {
  'merged-open': 'merged but not closed',
  'half-merged': 'half merged',
  'aborted-merge': 'aborted merge',
  detached: 'detached',
  suspect: 'suspect',
  'not-side': 'not a side branch',
  'half-made': 'rerun open to resume',
  'next-milestone': 'waits for the next milestone',
};
const SHORT_FLAGS = ['merged-open', 'half-merged', 'aborted-merge', 'detached', 'not-side', 'half-made', 'next-milestone'];

/** @typedef {import('./core.mjs').Ctx} Ctx */
/** @typedef {import('./scan.mjs').Scan} Scan */
/** @typedef {import('./scan.mjs').SideRow} SideRow */
/** @typedef {{ok: boolean, name: string, why: string}} TidyRow */
/** @typedef {{ok: true} | {ok: false, lines: string[]}} WriteResult */

/** @param {string[]} list */
const cellOf = (list) => (list.length === 0 ? '-' : list.join(','));

/**
 * Names joined by ', ', every comma in them spaced too.
 * @param {string[]} names
 */
const nameList = (names) => names.join(',').replaceAll(',', ', ');

/**
 * @param {Ctx} ctx
 * @param {string[]} list
 */
function say(ctx, list) {
  for (const line of list) out(ctx.io, line);
}

/**
 * The words of a scan flag.
 * @param {string} flag
 */
export function flagText(flag) {
  if (flag.startsWith('shipped:')) return `already in prod via ${flag.slice('shipped:'.length)}`;
  return Object.hasOwn(FLAG_TEXT, flag) ? FLAG_TEXT[flag] : flag;
}

/**
 * YYYY-MM-DD as MM-DD; anything else as it is.
 * @param {string} s
 */
export function mmdd(s) {
  return /^.{4}-.{2}-.{2}$/s.test(s) ? s.slice(s.indexOf('-') + 1) : s;
}

/**
 * The version a milestone cell stands for ('tbd→v1.2.0' is v1.2.0), or ''.
 * @param {string} ms
 */
export function sideVer(ms) {
  if (ms.startsWith('tbd→')) return ms.slice('tbd→'.length);
  return ms === 'tbd' || ms === '-' ? '' : ms;
}

/**
 * True for a finished side whose branch is gone and whose milestone is reached: what that milestone shipped. The short
 * view leaves it out; status and the page list it under its milestone. A finished side of Milestone: tbd counts as
 * this milestone, which is never a reached one, so it stays in this milestone's bundle.
 * @param {Scan} scan
 * @param {SideRow} row
 */
export function sideHistory(scan, row) {
  const v = sideVer(row.ms);
  return row.cls === 'green' && row.repos.length === 0 && v !== ''
    && scan.ms.rows.some((ms) => ms.version === v && ms.state === 'reached');
}

/**
 * True when the short view lists the side. A side dropped with nothing left out is only counted, everywhere; a side
 * in history is only in status and on the page.
 * @param {Scan} scan
 * @param {SideRow} row
 */
export function sideShown(scan, row) {
  return row.cls !== 'dropped' && !sideHistory(scan, row);
}

/**
 * The reason of the plan's Waiting: or On hold:, else the title of the side's newest commit that main lacks; '-' when
 * there is neither.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 * @param {string} plan
 */
export async function sideStatus(ctx, scan, name, plan) {
  const held = plan === '' ? '' : (planField(plan, 'wait')[0] || planField(plan, 'hold')[0] || '');
  if (held !== '') return held;
  let best = { time: 0, line: '' };
  for (const table of scan.repos) {
    if (!scanHas(table, name)) continue;
    const args = ['log', '-1', '--format=%ct %s', `refs/heads/${name}`, '^refs/heads/main'];
    const r = await git(ctx, table.repo, args, { stderr: 'drop', cache: scan.cache });
    const line = firstLine(r.out);
    const time = Number(line.split(' ')[0]) || 0;
    if (line !== '' && (best.line === '' || time > best.time)) best = { time, line };
  }
  const cut = best.line.indexOf(' ');
  return (cut === -1 ? best.line : best.line.slice(cut + 1)) || '-';
}

/**
 * Commits main lacks, summed over the side's repos.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {string[]} repos
 * @param {import('./core.mjs').GitCache} [cache]
 */
export async function sideAhead(ctx, name, repos, cache) {
  let n = 0;
  for (const key of repos) n += Number(await ahead(ctx, key, name, cache)) || 0;
  return n;
}

/**
 * The scan the short view, status and the page draw from.
 * @param {Ctx} ctx
 * @returns {Promise<Scan>}
 */
export function mapLoad(ctx) {
  return scanSides(ctx);
}

/** @param {Ctx} ctx */
export function shortFirst(ctx) {
  return `trunk.mjs short map · ${show(ctx.root)}`;
}

/**
 * The number of entries `git status --porcelain -z` lists: a rename or copy carries its source as a second item.
 * @param {string} z
 */
function statusCount(z) {
  const items = zSplit(z);
  let n = 0;
  for (let i = 0; i < items.length; i += 1) {
    n += 1;
    if (/[RC]/.test(items[i].slice(0, 2))) i += 1;
  }
  return n;
}

/**
 * Each repo's main tip and the uncommitted changes of its main checkout, which a session reads at its start instead of
 * a handoff line; the checkout's HEAD too when it is not on main.
 * @param {Ctx} ctx
 */
export async function shortMains(ctx) {
  const found = [];
  for (const key of ctx.keys) {
    const repo = repoDir(ctx, key);
    const tip = await git(ctx, repo, ['rev-parse', '-q', '--verify', 'refs/heads/main'], { stderr: 'pass' });
    const status = await git(ctx, repo, ['status', '--porcelain', '-z'], { stderr: 'drop' });
    const head = await git(ctx, repo, ['symbolic-ref', '-q', 'HEAD'], { stderr: 'pass' });
    const ref = head.code === 0 ? firstLine(head.out) : 'detached';
    const main = (tip.code === 0 ? firstLine(tip.out) : '(none)').slice(0, 12);
    const line = `${key === '.' ? '' : `${key}: `}main ${main} · uncommitted changes ${statusCount(status.out)}`;
    found.push(ref === 'refs/heads/main' ? line : `${line} · checkout HEAD ${ref.replace(/^refs\/heads\//, '')}`);
  }
  return found;
}

/**
 * The highest reached milestone, or null.
 * @param {Scan} scan
 */
function lastReached(scan) {
  let top = 0;
  /** @type {import('./scan.mjs').MsRow|null} */
  let found = null;
  for (const row of scan.ms.rows) {
    if (row.state === 'reached' && verKey(row.version) > top) {
      top = verKey(row.version);
      found = row;
    }
  }
  return found;
}

/** @param {Scan} scan */
export function shortMilestones(scan) {
  const now = `now ${mmdd(trunkToday())}`;
  if (scan.ms.ok === 0) return [`Milestone: no status board (docs/plans/status.md) · ${now}`];
  if (scan.ms.ok === 2) return [`Milestone: cannot read the milestone table ('## Milestones' of docs/plans/status.md) · ${now}`];
  const top = lastReached(scan);
  const reached = top === null ? 'no milestone reached' : `reached ${top.version} ${mmdd(top.date)}`;
  const current = scan.ms.current;
  if (current === '') return [`Milestone: ${reached} · no milestone in the table · ${now}`];
  const row = scan.ms.rows.find((r) => r.version === current);
  if (row === undefined) return [`Milestone: ${reached} → this ${current} (not in the table yet) · ${now}`];
  return [`Milestone: ${reached} → this ${current} "${row.name}" · QA ${row.qa} · ${now}`];
}

/**
 * The releases since the last milestone reached, the newest three.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function shortReleases(ctx, scan) {
  const since = scan.ms.rows.filter((row) => row.state === 'reached')
    .reduce((d, row) => (byteCompare(row.date, d) > 0 ? row.date : d), '');
  const rel = (await tagsByDay(ctx, scan)).filter((day) => byteCompare(day.date, since) >= 0);
  const found = rel.length > 3 ? [`Releases in between, ${rel.length - 3} more`] : [];
  for (const day of rel.slice(-3)) {
    const keys = day.keys.join(',');
    found.push(`Release in between: ${mmdd(day.date)} ${day.tags.join(' · ')}${keys === '.' ? '' : ` (${keys})`}`);
  }
  return found;
}

/**
 * The sides of this milestone.
 * @param {Scan} scan
 */
export function shortBundle(scan) {
  const current = scan.ms.current;
  if (current === '') return [];
  const marks = scan.sides.filter((row) => sideShown(scan, row) && sideVer(row.ms) === current).map((row) => `${row.mark} ${row.name}`);
  if (marks.length === 0) return [`${current} bundle: no side branch`];
  if (marks.length <= SHORT_CAP) return [`${current} bundle: ${marks.join(' · ')}`];
  return [`${current} bundle: ${marks.slice(0, SHORT_CAP).join(' · ')} · ${marks.length - SHORT_CAP} more`];
}

/**
 * One open side's lines.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {SideRow} row
 */
async function shortOpenRow(ctx, scan, row) {
  const n = await sideAhead(ctx, row.name, row.repos, scan.cache);
  const found = [`  ${row.mark} ${row.name} · repos ${cellOf(row.repos)} · ${n} commit(s) ahead · start ${mmdd(row.start)}`];
  const st = await sideStatus(ctx, scan, row.name, row.plan);
  return st === '-' ? found : [...found, `      ${st}`];
}

/**
 * Every open side, the first ten with their lines.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function shortOpen(ctx, scan) {
  const open = scan.sides.filter((row) => row.cls === 'default' || row.cls === 'gray');
  if (open.length === 0) return ['Open side branches: none'];
  const found = [`Open side branches ${open.length}`];
  for (const row of open.slice(0, SHORT_CAP)) found.push(...(await shortOpenRow(ctx, scan, row)));
  if (open.length > SHORT_CAP) found.push(`  ${open.length - SHORT_CAP} more: ${open.slice(SHORT_CAP).map((row) => row.name).join(', ')}`);
  return found;
}

/**
 * The repos holding stashes no branch owns, as '<key> <count>' joined by ' · '; '' for none.
 * @param {Scan} scan
 */
function looseText(scan) {
  return looseStashes(scan).map((row) => `${row.key} ${row.count}`).join(' · ');
}

/**
 * What the sides would lose, and the stashes no branch owns.
 * @param {Scan} scan
 */
export function shortMissing(scan) {
  const rows = scan.sides.filter((row) => row.missing > 0);
  const loose = looseText(scan);
  const found = [];
  if (rows.length > 0) {
    const total = rows.reduce((n, row) => n + row.missing, 0);
    const more = rows.length > SHORT_CAP ? ` · ${rows.length - SHORT_CAP} more` : '';
    found.push(`Left out ${total}: ${rows.slice(0, SHORT_CAP).map((row) => `${row.name} ${row.missing}`).join(' · ')}${more}`);
  }
  if (loose !== '') found.push(`Left out: branchless stashes (per repo) ${loose}`);
  return found;
}

/**
 * The sides that carry the flag (shipped matches any shipped:<tag>); with onlyCurrent, only those of this milestone.
 * @param {Scan} scan
 * @param {string} flag
 * @param {boolean} onlyCurrent
 */
export function flagNames(scan, flag, onlyCurrent) {
  return scan.sides
    .filter((row) => row.flags.some((f) => f === flag || (flag === 'shipped' && f.startsWith('shipped:'))))
    .filter((row) => !onlyCurrent || row.ms.replace(/^tbd→/, '') === scan.ms.current)
    .map((row) => row.name);
}

/**
 * The suspect lines: a suspect commit is quoted, as the side may be open for days and the commit is the evidence.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
async function suspectLines(ctx, scan) {
  const names = flagNames(scan, 'suspect', false);
  const found = [];
  for (const name of names.slice(0, SHORT_EACH_CAP)) {
    const [first] = await suspects(ctx, scan, name);
    const quoted = first === undefined ? '' : `${first.key === '.' ? '' : `${first.key} `}${first.commit.split('\t')[0]}`;
    found.push(`Suspect: ${name} — side branch work landed on main? ${quoted}`);
  }
  if (names.length > SHORT_EACH_CAP) found.push(`Suspect, ${names.length - SHORT_EACH_CAP} more: ${nameList(names.slice(SHORT_EACH_CAP))}`);
  return found;
}

/**
 * The 'already in prod' lines of this milestone's sides, one per tag.
 * @param {Scan} scan
 */
function shippedLines(scan) {
  const tags = [...new Set(scan.sides.flatMap((row) => row.flags.filter((f) => f.startsWith('shipped:'))))].sort(byteCompare);
  return tags.flatMap((flag) => {
    const names = scan.sides.filter((row) => row.ms.replace(/^tbd→/, '') === scan.ms.current && row.flags.includes(flag)).map((row) => row.name);
    return names.length === 0 ? [] : [`${flagText(flag)}: ${nameList(names)}`];
  });
}

/**
 * One line per flag the sides carry.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function shortFlags(ctx, scan) {
  const found = SHORT_FLAGS.flatMap((flag) => {
    const names = flagNames(scan, flag, false);
    return names.length === 0 ? [] : [`${flagText(flag)}: ${nameList(names)}`];
  });
  return [...found, ...(await suspectLines(ctx, scan)), ...shippedLines(scan)];
}

/**
 * For each side whose plan is closed and that still has a branch: whether tidy removes it, and else why not.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @returns {Promise<TidyRow[]>}
 */
export async function tidyRows(ctx, scan) {
  const rows = [];
  for (const row of scan.sides) {
    if (row.plan === '' || row.repos.length === 0 || !planClosed(row.plan)) continue;
    const reasons = await tidyBlockers(ctx, row.name, scan.cache);
    const why = reasons.map((reason) => reason.replace(/^\.: /, '')).join(',').replaceAll(',', '; ');
    rows.push({ ok: reasons.length === 0, name: row.name, why });
  }
  return rows;
}

/**
 * What tidy would remove, and the first three sides it keeps with their first reason.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function shortTidy(ctx, scan) {
  const rows = await tidyRows(ctx, scan);
  if (rows.length === 0) return [];
  const ok = rows.filter((row) => row.ok).map((row) => row.name).join(', ');
  const kept = rows.filter((row) => !row.ok);
  const found = [`To tidy:${ok === '' ? '' : ` can remove ${ok}`}`];
  for (const row of kept.slice(0, SHORT_EACH_CAP)) {
    const reasons = row.why.split('; ');
    found.push(`  ${row.name} — kept: ${reasons[0]}${reasons.length > 1 ? ` (${reasons.length - 1} more)` : ''}`);
  }
  const rest = kept.slice(SHORT_EACH_CAP).map((row) => row.name);
  if (rest.length > 0) found.push(`  kept, ${rest.length} more: ${rest.join(', ')}`);
  return found;
}

/**
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export function shortFooter(ctx, scan) {
  return `Stale facts ${staleFacts(ctx)} · dropped · superseded ${scan.sides.filter((row) => row.cls === 'dropped').length}`;
}

/**
 * The short view. Returns its scan, which a merge's report hands on to mapRefreshIfOpen.
 * @param {Ctx} ctx
 * @returns {Promise<Scan>}
 */
export async function cmdShort(ctx) {
  out(ctx.io, shortFirst(ctx));
  say(ctx, await shortMains(ctx));
  const scan = await mapLoad(ctx);
  say(ctx, scan.warnings);
  say(ctx, shortMilestones(scan));
  say(ctx, await shortReleases(ctx, scan));
  say(ctx, shortBundle(scan));
  say(ctx, await shortOpen(ctx, scan));
  say(ctx, shortMissing(scan));
  say(ctx, await shortFlags(ctx, scan));
  say(ctx, await shortTidy(ctx, scan));
  out(ctx.io, shortFooter(ctx, scan));
  return scan;
}

/**
 * Each side's repos and commits; the sides a reached milestone shipped under that milestone.
 * @param {Ctx} ctx
 * @returns {Promise<number>}
 */
export async function cmdStatus(ctx) {
  out(ctx.io, `trunk.mjs status · ${show(ctx.root)}`);
  const scan = await mapLoad(ctx);
  for (const row of scan.sides) say(ctx, await statusSide(ctx, scan, row, ''));
  say(ctx, await statusReached(ctx, scan));
  say(ctx, statusLoose(scan));
  out(ctx.io, shortFooter(ctx, scan));
  return 0;
}

/**
 * Under each reached milestone, in table order, the sides it shipped.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function statusReached(ctx, scan) {
  const found = [];
  for (const ms of scan.ms.rows) {
    if (ms.state !== 'reached') continue;
    const sides = [];
    for (const row of scan.sides) sides.push(...(await statusSide(ctx, scan, row, ms.version)));
    if (sides.length > 0) found.push(`Reached milestone ${ms.version} (${mmdd(ms.date)})`, ...sides);
  }
  return found;
}

/** @param {Scan} scan */
export function statusLoose(scan) {
  const loose = looseText(scan);
  return loose === '' ? [] : [`Left out: branchless stashes (per repo) ${loose}`];
}

/**
 * The side's lines: with reached '' only the sides outside history, else only those in the history of that milestone.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {SideRow} row
 * @param {string} reached
 */
export async function statusSide(ctx, scan, row, reached) {
  if (row.cls === 'dropped') return [];
  if (sideHistory(scan, row) ? sideVer(row.ms) !== reached : reached !== '') return [];
  const txt = row.flags.map(flagText).join(', ');
  const title = `${row.mark} ${row.name} · ${row.cls} · milestone ${row.ms} · repos ${cellOf(row.repos)} · left out ${row.missing}`;
  const found = [`${title} · start ${mmdd(row.start)}${txt === '' ? '' : ` · ${txt}`}`];
  if (row.plan !== '') found.push(`    plan ${show(row.plan)}`);
  return [...found, ...detailLines(await sideDetail(ctx, scan, row.name))];
}

/**
 * The lines under a side's title: per repo its worktree and each commit not on main, then the plan's ledger ids.
 * @param {import('./scan.mjs').Detail} detail
 * @returns {string[]}
 */
function detailLines(detail) {
  const found = [];
  for (const repo of detail.repos) {
    const where = `    ${repo.key} · ${repo.worktree === '-' ? '-' : show(repo.worktree)}`;
    if (repo.commits.length === 0) found.push(where);
    for (const commit of repo.commits) found.push(`${where} · ${commit}`);
  }
  for (const { id, state } of detail.ledger) found.push(`    ${id} ${state}`);
  return found;
}

/** @param {string} s a cell that is '-' when empty */
const orEmpty = (s) => (s === '-' ? '' : s);

/**
 * The detail object of a side.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @param {string} name
 */
async function jsonDetail(ctx, scan, name) {
  const detail = await sideDetail(ctx, scan, name);
  return {
    repos: detail.repos.map((repo) => ({ key: repo.key, worktree: repo.worktree === '-' ? '-' : show(repo.worktree), commits: repo.commits })),
    ledger: detail.ledger.map(({ id, state }) => ({ id, state })),
  };
}

/**
 * Every side but the dropped ones; history marks those the page lists under their reached milestone instead of
 * drawing them.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
async function jsonSides(ctx, scan) {
  const sides = [];
  for (const row of scan.sides.filter((r) => r.cls !== 'dropped')) {
    sides.push({
      name: row.name, class: row.cls, mark: row.mark, milestone: row.ms, repos: row.repos, start: row.start,
      status: await sideStatus(ctx, scan, row.name, row.plan), missing: row.missing, flags: row.flags,
      plan: row.plan === '' ? '-' : posixKey(ctx.root, row.plan), history: sideHistory(scan, row), detail: await jsonDetail(ctx, scan, row.name),
    });
  }
  return sides;
}

/**
 * The suspect commits of each side flagged suspect.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
async function jsonSuspects(ctx, scan) {
  const found = [];
  for (const row of scan.sides.filter((r) => r.flags.includes('suspect'))) {
    for (const { key, commit } of await suspects(ctx, scan, row.name)) found.push({ name: row.name, key, commit });
  }
  return found;
}

/**
 * The data of the page: one line of JSON, every '<' written as \u003c so the data block can never hold '</script>'.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function mapJson(ctx, scan) {
  const data = {
    root: show(ctx.root),
    today: trunkToday(),
    milestones: scan.ms.rows.map((r) => ({ version: r.version, name: orEmpty(r.name), state: r.state, date: orEmpty(r.date), qa: orEmpty(r.qa) })),
    releases: (await tagsByDay(ctx, scan)).map((day) => ({ date: day.date, tag: day.tags.join(', '), repos: day.keys })),
    sides: await jsonSides(ctx, scan),
    dropped: scan.sides.filter((row) => row.cls === 'dropped').length,
    tidy: (await tidyRows(ctx, scan)).map(({ name, ok, why }) => ({ name, ok, why })),
    stale: staleFacts(ctx),
    suspects: await jsonSuspects(ctx, scan),
    loose: looseStashes(scan),
  };
  return JSON.stringify(data).replaceAll('<', '\\u003c');
}

/** @param {Ctx} ctx */
function mapFile(ctx) {
  return path.join(ctx.root, '.superpowers', 'trunk-map.html');
}

/**
 * The code of a file system error (one naming its syscall); any other throw is a bug and propagates.
 * @param {unknown} e
 * @returns {string}
 */
function fsCode(e) {
  const f = /** @type {{syscall?: unknown, code?: unknown}|null|undefined} */ (e);
  if (typeof f?.syscall !== 'string' || typeof f.code !== 'string') throw e;
  return f.code;
}

/**
 * Writes text to page through a temp file beside it, so a reader never sees half a page. A file system error is the
 * Stop line, its code last.
 * @param {string} page
 * @param {string} text
 * @returns {Promise<WriteResult>}
 */
async function writePage(page, text) {
  const temp = `${page}.new.${process.pid}`;
  try {
    writeFileSync(temp, text);
    await renameRetried(temp, page);
    return { ok: true };
  } catch (e) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // The Stop line names the page; a temp file left beside it is overwritten by the next run.
    }
    return { ok: false, lines: [`Stop: could not write the map HTML — ${show(page)} (${fsCode(e)})`] };
  }
}

/**
 * Writes the page from the scan, the data in place of the one DATA_LINE line of map.html (its line end kept). Prints
 * nothing: returns the lines that say why it could not, a file system error with its code.
 * @param {Ctx} ctx
 * @param {Scan} scan
 * @returns {Promise<WriteResult>}
 */
export async function mapWrite(ctx, scan) {
  const page = mapFile(ctx);
  const stop = `Stop: could not write the map HTML — ${show(page)}`;
  const template = path.join(ctx.scriptDir, 'lib', 'trunk', 'map.html');
  if (!isFile(template)) return { ok: false, lines: ['no map.html — copy it along into lib/trunk/ next to trunk.mjs', stop] };
  let parts;
  try {
    parts = readFileSync(template, 'utf8').split('\n');
  } catch (e) {
    return { ok: false, lines: [`Stop: could not write the map HTML — cannot read ${show(template)} (${fsCode(e)})`] };
  }
  const at = parts.flatMap((line, i) => (line.replace(/\r$/, '') === DATA_LINE ? [i] : []));
  if (at.length !== 1) {
    return { ok: false, lines: [`Stop: could not write the map HTML — map.html holds the ${DATA_LINE} line ${at.length} times, not once`] };
  }
  try {
    mkdirSync(path.dirname(page), { recursive: true });
  } catch (e) {
    return { ok: false, lines: [`${stop} (${fsCode(e)})`] };
  }
  parts[at[0]] = `${await mapJson(ctx, scan)}${parts[at[0]].endsWith('\r') ? '\r' : ''}`;
  return writePage(page, parts.join('\n'));
}

/**
 * True for a file this user may run: on POSIX its exec bit must allow it, as for a command on PATH.
 * @param {string} p
 */
function isRunnable(p) {
  if (!isFile(p)) return false;
  if (isWin) return true;
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The weft CLI: on PATH (win32: weft.exe only), else the app's own folder; null when neither has it.
 * @param {Ctx} ctx
 * @returns {string|null}
 */
export function weftBin(ctx) {
  const found = resolveCommand(isWin ? 'weft.exe' : 'weft', { env: process.env, cwd: ctx.root, trusted: true });
  if (found !== null) return found.file;
  const own = path.join(os.homedir(), '.weft', 'bin', isWin ? 'weft.exe' : 'weft');
  return isRunnable(own) ? own : null;
}

/**
 * The file URL of the page, every byte outside [A-Za-z0-9/._~-] percent-encoded: the form Weft keeps for a path with
 * a space or a non-ASCII letter in it.
 * @param {Ctx} ctx
 */
export function mapUrl(ctx) {
  return fileUrl(mapFile(ctx));
}

/**
 * Reloads the Weft window that shows the page; with open, opens one when none does. Weft's failures are ignored.
 * @param {Ctx} ctx
 * @param {boolean} open
 */
export async function mapShow(ctx, open) {
  const weft = weftBin(ctx);
  if (weft === null) return;
  const opts = { cwd: ctx.root, env: process.env, io: ctx.io };
  const url = mapUrl(ctx);
  const raw = `file://${show(mapFile(ctx))}`;
  const list = (await captureTool(weft, ['browser', 'list'], opts)).stdout;
  if (list.includes(url)) await captureTool(weft, ['browser', 'reload', url], opts);
  else if (list.includes(raw)) await captureTool(weft, ['browser', 'reload', raw], opts);
  else if (open) await captureTool(weft, ['browser', 'open', url], opts);
}

/**
 * Writes the page, prints its path (and under WSL its Windows path), and opens it in Weft when the weft CLI is there.
 * @param {Ctx} ctx
 * @returns {Promise<number>}
 */
export async function cmdMap(ctx) {
  out(ctx.io, `trunk.mjs map · ${show(ctx.root)}`);
  const r = await mapWrite(ctx, await mapLoad(ctx));
  if (!r.ok) {
    say(ctx, r.lines);
    throw new TrunkExit(1);
  }
  const page = mapFile(ctx);
  out(ctx.io, show(page));
  const distro = process.env.WSL_DISTRO_NAME;
  if (distro && !isWin) out(ctx.io, `Windows path: ${wslWindowsPath(page, distro)}`);
  if (weftBin(ctx) === null) {
    out(ctx.io, 'no Weft CLI — open the path above in a browser');
    return 0;
  }
  await mapShow(ctx, true);
  return 0;
}

/**
 * After a merge: rewrites the page from the scan the short view just made, and reloads it only if a Weft window shows
 * it. A page that cannot be written is left as it is, without a word: the merge's own result stands.
 * @param {Ctx} ctx
 * @param {Scan} scan
 */
export async function mapRefreshIfOpen(ctx, scan) {
  const r = await mapWrite(ctx, scan);
  if (r.ok) await mapShow(ctx, false);
}
