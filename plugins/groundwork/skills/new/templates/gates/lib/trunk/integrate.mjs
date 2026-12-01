// @ts-check
// trunk.mjs merge, steps 3, 4 and 7: the temp placement of the repos, each repo's install and verify or check, the docs
// gate, the diagnosis of a broken repo outside the side, and the cleanup. The temp branch is trunk-tmp/<name> and the
// placement <root>/.worktrees/.trunk-tmp/<name>/<repo folder>; the umbrella's docs git gets neither. The merge's state
// is the run merge.mjs makes. Importing it runs nothing.
import { closeSync, openSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lines } from '../text.mjs';
import { git, zSplit } from './git.mjs';
import { out } from './io.mjs';
import { isUnder, show } from './paths.mjs';
import { pickPort, runChild } from './spawn.mjs';
import { firstLine, hasBranch, isDir, isFile, repoDir, tmpRemove, wtList } from './core.mjs';

const isWin = process.platform === 'win32';
// The need in GB given to heavy.mjs for install, verify and check alike.
const HEAVY_NEED = '4';
// The docs gate's row key: no repo key can take it (a unit is a folder name, with no '/'), not even a unit docs.
export const DOCS_KEY = 'docs/';
// A gate log's lines a failed repo gate shows.
const TAIL_LINES = 15;
// The folder, beside a merge's places, of the placement of every repo at its main that diagnose makes.
const DIAG = '.diag';

/** @typedef {import('./core.mjs').Ctx} Ctx */
/**
 * One merge. plan: its plan file; review: the plan's Review: field at step 2; side: the repos holding the branch, merge:
 * those with side commits (both in key order); marks and counts: each repo-to-merge's review hash and side commit count;
 * notes: lines only reported; tag: names this run's logs; tmp: a temp placement may exist; stopped: a check stopped it;
 * intBase: the main each repo was placed at; intTip: the integration commit of each repo to merge. stop prints a stop
 * line and marks the run stopped.
 * @typedef {{name: string, partial: boolean, plan: string, review: string, side: string[], merge: string[],
 *   marks: Map<string, string>, counts: Map<string, string>, notes: string[], tag: string, tmp: boolean,
 *   stopped: boolean, intBase: Map<string, string>, intTip: Map<string, string>,
 *   stop(key: string, reason: string): void}} Run
 */
/** One gate's result: why it failed ('' when it passed), its whole seconds and its log. @typedef {{key: string, why: string, secs: number, log: string}} GateRow */

/**
 * @param {string} file
 * @returns {string[]} its lines; none when it cannot be read
 */
function fileLines(file) {
  try {
    return lines(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

/** @param {number} t0 a Date.now() */
const secondsSince = (t0) => Math.floor((Date.now() - t0) / 1000);

/** @param {string} a @param {string} b */
const sameVar = (a, b) => (isWin ? a.toUpperCase() === b.toUpperCase() : a === b);

/**
 * @param {Ctx} ctx
 * @param {string} name
 * @param {string} key
 * @returns {string} that repo's temp place
 */
export function tmpDir(ctx, name, key) {
  return path.join(ctx.tmpRoot, name, path.basename(repoDir(ctx, key)));
}

/**
 * The repos of the placement: those to merge in a single repo, every code repo in an umbrella.
 * @param {Ctx} ctx
 * @param {Run} run
 */
export function batchKeys(ctx, run) {
  return ctx.mode === 'single' ? [...run.merge] : [...ctx.keys];
}

/**
 * Step 7, at the end whatever happened, and before every round: every temp worktree under the placement (detached ones
 * too, which have no branch to find them by), the folder, and the temp branch. A worktree add that died leaves its
 * record locked, which worktree remove refuses, so those records are unlocked first.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {Promise<{ok: true} | {ok: false, line: string}>} not ok when the folder could not go; the temp branch goes
 *   either way
 */
export async function tmpClear(ctx, name) {
  const base = path.join(ctx.tmpRoot, name);
  for (const repo of ctx.repos) {
    for (const wt of await wtList(ctx, repo)) {
      if (wt.state === 'locked' && isUnder(wt.path, base)) await git(ctx, repo, ['worktree', 'unlock', wt.path], { stderr: 'drop' });
    }
  }
  const removed = await tmpRemove(ctx, base);
  for (const repo of ctx.repos) {
    if (await hasBranch(ctx, repo, `trunk-tmp/${name}`)) {
      await git(ctx, repo, ['update-ref', '-d', `refs/heads/trunk-tmp/${name}`], { stderr: 'pass' });
    }
  }
  try {
    rmdirSync(ctx.tmpRoot);
  } catch {
    // Another merge's placement is still there, or none was made: the folder stays or is already gone.
  }
  return removed;
}

/**
 * @param {Ctx} ctx
 * @param {string} wt
 */
async function headOf(ctx, wt) {
  return firstLine((await git(ctx, wt, ['rev-parse', 'HEAD'], { stderr: 'pass' })).out);
}

/**
 * Places one repo at its main: on the temp branch for a repo to merge, detached for any other. git makes the folders
 * leading to it.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 * @returns {Promise<string|null>} the temp place, or null once stopped
 */
async function placeRepo(ctx, run, key) {
  const wt = tmpDir(ctx, run.name, key);
  const how = run.merge.includes(key) ? ['-b', `trunk-tmp/${run.name}`] : ['--detach'];
  const r = await git(ctx, repoDir(ctx, key), ['worktree', 'add', '-q', ...how, wt, 'refs/heads/main'], { stderr: 'merge' });
  if (r.code !== 0) {
    run.stop(key, `could not make the temp worktree — ${firstLine(r.out)}`);
    return null;
  }
  run.intBase.set(key, await headOf(ctx, wt));
  return wt;
}

/**
 * Merges the review hash into the temp place. A conflict is listed and undone.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 * @param {string} wt
 * @returns {Promise<boolean>} false once stopped
 */
async function mergeInto(ctx, run, key, wt) {
  const r = await git(ctx, wt, ['merge', '-q', '--no-ff', '-m', `chore(trunk): merge ${run.name}`, '-m', `Ref: ${run.name}`,
    run.marks.get(key) ?? ''], { stderr: 'merge' });
  if (r.code === 0) {
    run.intTip.set(key, await headOf(ctx, wt));
    return true;
  }
  const files = zSplit((await git(ctx, wt, ['diff', '--name-only', '--diff-filter=U', '-z'], { stderr: 'pass' })).out);
  if (files.length > 0) {
    run.stop(key, `conflict — ${files.join(' ')}. In the side worktree, make the same combination with git merge main, fix it, then run again`);
  } else {
    run.stop(key, `could not integrate — ${firstLine(r.out)}`);
  }
  await git(ctx, wt, ['merge', '--abort'], { stderr: 'drop' });
  return false;
}

/**
 * Step 3: each repo to merge on trunk-tmp/<name> from its main with the review hash merged in (--no-ff, so main's
 * first-parent line gets one merge commit); in an umbrella every other repo detached at its main, so a gate that reads a
 * sibling reads the merged result, never a main checkout. Sets intBase and intTip. Conflicts are listed per repo and
 * undone, then it stops; the places go with the cleanup.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} false once stopped
 */
export async function integrate(ctx, run) {
  run.intBase = new Map();
  run.intTip = new Map();
  let ok = true;
  for (const key of batchKeys(ctx, run)) {
    const wt = await placeRepo(ctx, run, key);
    if (wt === null) return false;
    if (run.merge.includes(key) && !(await mergeInto(ctx, run, key, wt))) ok = false;
  }
  return ok;
}

/**
 * The env of a gate's children: trunk's, with the git local variables removed and the caller's own LC_ALL (git alone
 * runs under LC_ALL=C), so a gate run at merge time sees what a hand run sees.
 * @param {Ctx} ctx
 * @returns {NodeJS.ProcessEnv}
 */
function baseEnv(ctx) {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [name, value] of Object.entries(ctx.git.env)) if (!sameVar(name, 'LC_ALL')) env[name] = value;
  for (const [name, value] of Object.entries(process.env)) if (sameVar(name, 'LC_ALL')) env[name] = value;
  return env;
}

/**
 * baseEnv plus CI=1 (a running dev server is not reused) and the free port.
 * @param {Ctx} ctx
 * @param {number} port
 */
function gateEnv(ctx, port) {
  const env = baseEnv(ctx);
  for (const name of Object.keys(env)) if (sameVar(name, 'CI') || sameVar(name, 'E2E_PORT')) delete env[name];
  env.CI = '1';
  env.E2E_PORT = String(port);
  return env;
}

/**
 * The lists of <wt>/scripts/check.json, read by JSON parse (a leading BOM dropped), or why the gate cannot run target.
 * @param {string} wt
 * @param {string} target
 * @returns {{why: string} | {lists: object}}
 */
function readLists(wt, target) {
  const file = path.join(wt, 'scripts', 'check.json');
  const shown = `${show(wt)}/scripts/check.json`;
  if (!isFile(file)) return { why: `no ${target} — ${shown} is missing` };
  /** @type {unknown} */
  let lists;
  try {
    const text = readFileSync(file, 'utf8');
    lists = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch (e) {
    return { why: `bad check.json — ${shown}: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (typeof lists !== 'object' || lists === null || !Object.hasOwn(lists, target)) {
    return { why: `no ${target} — ${shown} has no ${target} list` };
  }
  return { lists };
}

/**
 * The tracked files a gate changed, unquoted: a renamed one as '<from> -> <to>'.
 * @param {Ctx} ctx
 * @param {string} wt
 * @returns {Promise<string[]>}
 */
async function trackedChanges(ctx, wt) {
  const r = await git(ctx, wt, ['status', '--porcelain', '-z', '--untracked-files=no', '--ignore-submodules=none'], { stderr: 'pass' });
  const items = zSplit(r.out);
  const changed = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (/^(R|C)|^.(R|C)/.test(item)) {
      changed.push(`${items[i + 1] ?? ''} -> ${item.slice(3)}`);
      i += 1;
    } else {
      changed.push(item.slice(3));
    }
  }
  return changed;
}

/**
 * What a gate that exited 0 still fails on: a 'SKIP: source not found' line (a gate missed its sibling repo, so the
 * placement is wrong; other SKIP lines are the project's own), and a tracked file the commands changed.
 * @param {Ctx} ctx
 * @param {string} wt
 * @param {string} head the place's HEAD before the commands
 * @param {string} log
 */
async function afterGate(ctx, wt, head, log) {
  if (fileLines(log).some((line) => line.includes('SKIP: source not found'))) {
    return 'SKIP: source not found — a gate could not find its sibling repo (the placement is wrong)';
  }
  const changed = await trackedChanges(ctx, wt);
  if ((await headOf(ctx, wt)) !== head) changed.push('(HEAD moved)');
  return changed.length === 0 ? '' : `tracked files changed — ${changed.join(' ')}`;
}

/**
 * The gate of one place, its output into the log fd.
 * @param {Ctx} ctx
 * @param {string} wt
 * @param {string} target
 * @param {number} fd
 * @param {string} log
 * @returns {Promise<string>}
 */
async function gateIn(ctx, wt, target, fd, log) {
  const check = path.join(wt, 'scripts', 'check.mjs');
  if (!isFile(check)) return `no gate — ${show(wt)}/scripts/check.mjs is missing`;
  const read = readLists(wt, target);
  if ('why' in read) return read.why;
  const heavy = path.join(wt, 'scripts', 'heavy.mjs');
  const wrap = isFile(heavy) ? [process.execPath, heavy, HEAVY_NEED] : [];
  const port = await pickPort();
  if (port === null) return 'no free port — all 20 picked in 20000-29999 are in use';
  const head = await headOf(ctx, wt);
  /** @type {{cwd: string, env: NodeJS.ProcessEnv, stdio: Array<'ignore'|number>, io: import('./io.mjs').Io}} */
  const opts = { cwd: wt, env: gateEnv(ctx, port), stdio: ['ignore', fd, fd], io: ctx.io };
  if (Object.hasOwn(read.lists, 'install') && (await runChild([...wrap, process.execPath, check, 'install'], opts)) !== 0) {
    return 'install failed';
  }
  if ((await runChild([...wrap, process.execPath, check, target], opts)) !== 0) return `${target} failed`;
  return afterGate(ctx, wt, head, log);
}

/**
 * The name of the log of target run in the place wt: <place folder>-<target>, with diag- in front in the placement
 * diagnose makes, so its run never overwrites the log the batch's stop line names.
 * @param {string} wt
 * @param {string} target
 */
function placeLog(wt, target) {
  const what = `${path.basename(wt)}-${target}`;
  return path.basename(path.dirname(wt)) === DIAG ? `diag-${what}` : what;
}

/**
 * The repo's install (when check.json lists one), then target, through node scripts/check.mjs in the place, wrapped in
 * its scripts/heavy.mjs when there is one, with CI=1 and a free E2E_PORT. Their output goes to the place's gate log.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} wt the place
 * @param {'verify'|'check'} target
 * @returns {Promise<string>} why it failed; '' when it passed
 */
export async function gateCmd(ctx, run, wt, target) {
  const log = gateLog(ctx, run, placeLog(wt, target));
  const fd = openSync(log, 'w');
  try {
    return await gateIn(ctx, wt, target, fd, log);
  } finally {
    closeSync(fd);
  }
}

/**
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} what
 * @returns {string} the log of one gate of this run
 */
export function gateLog(ctx, run, what) {
  return path.join(ctx.stateDir, 'logs', `gate-${run.tag}-${what}.log`);
}

/**
 * @param {string} key
 * @param {string} why '' when it passed
 * @param {number} secs
 * @param {string} log
 * @returns {GateRow}
 */
export function gateRow(key, why, secs, log) {
  return { key, why, secs, log };
}

/**
 * The docs gate of the integrated result (single repo) or of the umbrella's docs. No gate script is a failure, never a
 * quiet pass. Its row is keyed DOCS_KEY.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<GateRow>}
 */
export async function docsGate(ctx, run) {
  const base = ctx.mode === 'single' ? tmpDir(ctx, run.name, '.') : ctx.root;
  const log = gateLog(ctx, run, 'docs');
  const gate = path.join(base, 'scripts', 'check-docs.mjs');
  const t0 = Date.now();
  if (!isFile(gate)) {
    const why = `no docs gate — there is no ${show(base)}/scripts/check-docs.mjs`;
    writeFileSync(log, `${why}\n`);
    return gateRow(DOCS_KEY, why, secondsSince(t0), log);
  }
  const fd = openSync(log, 'w');
  let code;
  try {
    code = await runChild([process.execPath, gate, path.join(base, 'docs')], { cwd: base, env: baseEnv(ctx), stdio: ['ignore', fd, fd], io: ctx.io });
  } finally {
    closeSync(fd);
  }
  return gateRow(DOCS_KEY, code === 0 ? '' : 'docs gate failed', secondsSince(t0), log);
}

/**
 * Step 4: each repo of the placement, verify for a repo to merge and check for any other, then the docs gate.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<GateRow[]>}
 */
export async function gateBatch(ctx, run) {
  const rows = [];
  for (const key of batchKeys(ctx, run)) {
    const wt = tmpDir(ctx, run.name, key);
    const target = run.merge.includes(key) ? 'verify' : 'check';
    const t0 = Date.now();
    const why = await gateCmd(ctx, run, wt, target);
    rows.push(gateRow(key, why, secondsSince(t0), gateLog(ctx, run, placeLog(wt, target))));
  }
  rows.push(await docsGate(ctx, run));
  return rows;
}

/**
 * Umbrella: a repo outside the side failed its check. It runs once more in a placement of every repo at its main (made
 * once, beside the batch): failing there too, that main was broken already; passing, this side broke it. Either way the
 * merge stops; it runs only on a failure, so the normal path costs nothing more.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 * @returns {Promise<string>}
 */
export async function diagnose(ctx, run, key) {
  const d = path.join(ctx.tmpRoot, run.name, DIAG);
  if (!isDir(d)) {
    for (const j of ctx.keys) {
      await git(ctx, repoDir(ctx, j), ['worktree', 'add', '-q', '--detach', path.join(d, `${ctx.umb}-${j}`), 'refs/heads/main'], { stderr: 'drop' });
    }
  }
  const wt = path.join(d, `${ctx.umb}-${key}`);
  if (!isDir(wt)) return 'could not diagnose — could not make the placement of every repo at its main tip';
  if ((await gateCmd(ctx, run, wt, 'check')) === '') {
    return `this side branch broke ${key} — in the placement of every repo at its main tip, ${key} check passes`;
  }
  return `main already broken: ${key} — ${key} check fails in the placement of every repo at its main tip too. Fix ${key}'s main first`;
}

/**
 * @param {Run} run
 * @param {string} key
 * @returns {string} what a row names
 */
function gateWhat(run, key) {
  if (key === DOCS_KEY) return 'docs gate';
  return `${key} ${run.merge.includes(key) ? 'verify' : 'check'}`;
}

/**
 * Prints each result of step 4. A failure stops the merge with its reason and its log, then the log's FAIL lines (the
 * docs gate) or last lines (a repo); a repo outside the side gets its diagnosis first.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {GateRow[]} rows
 * @returns {Promise<boolean>} false on any failure
 */
export async function gateVerdict(ctx, run, rows) {
  let ok = true;
  for (const row of rows) {
    if (row.why === '') {
      out(ctx.io, `②: ${gateWhat(run, row.key)} ok (${row.secs}s)`);
      continue;
    }
    ok = false;
    if (row.key === DOCS_KEY) {
      run.stop('.', `${row.why} — log ${show(row.log)}`);
      for (const line of fileLines(row.log).filter((l) => l.startsWith('FAIL'))) out(ctx.io, `  ${line}`);
      continue;
    }
    const outside = ctx.mode === 'umbrella' && !run.merge.includes(row.key);
    const why = outside ? `${row.why} · ${await diagnose(ctx, run, row.key)}` : row.why;
    run.stop(row.key, `${why} — log ${show(row.log)}`);
    for (const line of fileLines(row.log).slice(-TAIL_LINES)) out(ctx.io, `  ${line}`);
  }
  return ok;
}
