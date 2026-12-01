// @ts-check
// trunk.mjs open <name> and its entry screen. Every repo is judged before anything is made: judging and making repo by
// repo would leave a half-open side when a later repo stops. A rerun picks up what a dead run left: it adds a missing
// worktree, the missing stubs and env copies, and makes nothing twice. Importing it runs nothing.
import {
  chmodSync, constants, copyFileSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { lines } from '../text.mjs';
import { git, zSplit } from './git.mjs';
import { TrunkExit, out, shellArg } from './io.mjs';
import { posixKey, show } from './paths.mjs';
import {
  firstLine, hasBranch, isThere, mergeCommits, planClosed, planField, planFor, readText, reflogOrphans, refuseHeavy,
  refusePlace, repoDir, sideFolderFaults, sideState, spot, stubPath, stubState, stubText, stubTracked, takeLockOrRefuse,
  wtId, wtList,
} from './core.mjs';
import { ledgerIds } from './scan.mjs';
import { mapLoad, shortBundle, shortFooter, shortMilestones, shortMissing, shortOpen, tidyRows } from './map.mjs';

const isWin = process.platform === 'win32';
// Ledger ids the entry lists; the rest is 'Ledger, <N> more'.
const ENTRY_LEDGER_CAP = 5;
// Names Windows reserves for devices, in any case and with any extension: no file or folder can carry them.
const DEVICE_NAME = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$/i;
// The characters a unit folder name may hold for Claude Code to follow the stub's import of it.
const UNIT_FOLDER = /^[A-Za-z0-9._ -]+$/;
const DATED = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-/;
// A commit or a file change this recent means another session may be at work in the side.
const RECENT_S = 1800;
// The ignored .env* files a side worktree gets: never .env.example (no secret) or .env.production* (prod secrets stay
// out of side folders).
const ENV_SPECS = [':(glob)**/.env*', ':(exclude,glob)**/.env.example', ':(exclude,glob)**/.env.production*',
  ':(exclude,glob)**/node_modules/**', ':(exclude,glob).worktrees/**'];
// The files whose gate lines may read a sibling repo.
const SIBLING_FILES = [path.join('scripts', 'check.json'), 'Makefile', 'package.json'];
/** @type {Record<string, string>} */
const NOT_SIDE_WHY = {
  'no-marker': 'no side branch marker',
  locked: 'worktree locked',
  prunable: 'only the worktree record is left (prunable) — the side branch folder was deleted. Rerun open to resume',
  'half-made': 'no side worktree — rerun open to resume',
};

/** @typedef {import('./core.mjs').Ctx} Ctx */
/** @typedef {'resume'|'worktree'|'record'|'create'} Act */
/**
 * What open does in one repo: take the side up, add its worktree, clear a deleted worktree's record (rec) first, or
 * make it.
 * @typedef {{key: string, act: Act, rec: string}} Todo
 */
/**
 * One open: the side's name, whether a check stopped it, its plan, the keys the plan's scope names and what to do in
 * each repo of the side, in key order.
 * @typedef {{name: string, stopped: boolean, plan: string, scope: string[], todo: Todo[]}} OpenRun
 */

/**
 * @param {Ctx} ctx
 * @param {string[]} list
 */
function say(ctx, list) {
  for (const line of list) out(ctx.io, line);
}

/**
 * Prints the stop line; the run goes on judging, so every reason is printed before open ends.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {string} reason
 */
function openStop(ctx, run, key, reason) {
  out(ctx.io, `Stop: ${key}: ${reason}`);
  run.stopped = true;
}

/**
 * Why the name cannot be a folder name on Windows, or null.
 * @param {string} name
 */
function windowsFault(name) {
  for (const part of name.split('/')) {
    if (DEVICE_NAME.test(part)) return `${part} is a Windows device name`;
    if (part.endsWith('.') || part.endsWith(' ')) return 'it ends in a dot or a space';
    if (/[<>|"]/.test(part)) return 'it holds < > | or "';
  }
  return null;
}

/**
 * The branch of any repo, the umbrella docs git included, that differs from the name only by case, as the reason; or
 * null. On a file system that ignores case the two would share one ref file and one worktree folder.
 * @param {Ctx} ctx
 * @param {string} name
 */
async function caseFault(ctx, name) {
  const low = name.toLowerCase();
  for (const key of ctx.mode === 'single' ? ['.'] : ['.', ...ctx.keys]) {
    const r = await git(ctx, repoDir(ctx, key), ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/'], { stderr: 'drop' });
    const other = lines(r.out).find((branch) => branch !== name && branch.toLowerCase() === low);
    if (other !== undefined) return `it differs only by case from the branch ${other} in ${key}`;
  }
  return null;
}

/**
 * Refuses (exit 2) a name git does not take as a branch name as it is, and one that is no folder name on Windows or
 * differs only by case from a branch: a repo made on a Mac may be cloned on Windows.
 * @param {Ctx} ctx
 * @param {string} name
 */
export async function openNameOk(ctx, name) {
  // check-ref-format --branch expands @{-1} and the like, so its answer must be the name itself.
  const r = name === '' ? null : await git(ctx, ctx.root, ['check-ref-format', '--branch', name], { stderr: 'drop' });
  if (r === null || firstLine(r.out) !== name) {
    out(ctx.io, `Refused: bad name '${name}' — only a plan topic that passes git check-ref-format --branch unchanged can be a side branch name`);
    throw new TrunkExit(2);
  }
  const why = windowsFault(name) ?? (await caseFault(ctx, name));
  if (why === null) return;
  out(ctx.io, `Refused: bad name '${name}' — ${why}. A side branch name must also be a folder name on Windows and must not differ from another branch only by case`);
  throw new TrunkExit(2);
}

/**
 * Step 2: the one open plan whose side line names the side and whose file name, less the date and .md, is the name.
 * The file name is compared in NFC, the form names are typed in; macOS may store it decomposed.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {boolean} false once stopped
 */
function openPlan(ctx, run) {
  const plans = planFor(ctx, run.name);
  if (plans.length !== 1) {
    const why = plans.length === 0
      ? `no plan — no plan in docs/plans/ or docs/archive/ has 'Side branch: ${run.name}' in its head`
      : `two or more plans — ${plans.map(show).join(' ')}`;
    openStop(ctx, run, '.', why);
    return false;
  }
  const [plan] = plans;
  if (planClosed(plan)) {
    openStop(ctx, run, '.', `plan closed — ${show(plan)} (${planField(plan, 'state')[0] ?? ''})`);
    return false;
  }
  const file = path.basename(plan).replace(/\.md$/, '');
  const topic = (DATED.test(file) ? file.slice(11) : file).normalize('NFC');
  if (topic !== run.name) {
    openStop(ctx, run, '.', `name differs from the plan topic — the topic of ${show(plan)} is ${topic}`);
    return false;
  }
  run.plan = plan;
  return true;
}

/**
 * Step 4: the keys the plan touches, in key order: '.' for a single repo, the units of the plan's '> scope: fe+be' in
 * an umbrella, every repo for '> scope: all'.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {boolean} false once stopped
 */
function openScope(ctx, run) {
  if (ctx.mode === 'single') {
    run.scope = ['.'];
    return true;
  }
  let units = (planField(run.plan, 'scope')[0] ?? '').split(/[+ ]/).filter((unit) => unit !== '');
  if (units.length === 0) {
    openStop(ctx, run, '.', "no scope in the plan head — an umbrella names the repos to touch with '> scope: <unit>+<unit>'");
    return false;
  }
  if (units.includes('all')) units = [...ctx.keys];
  for (const unit of units) {
    if (!ctx.keys.includes(unit)) openStop(ctx, run, '.', `scope unit ${unit} is not a repo of this umbrella (repos: ${ctx.keys.join(' ')})`);
  }
  if (run.stopped) return false;
  run.scope = ctx.keys.filter((key) => units.includes(key));
  return true;
}

/**
 * @param {OpenRun} run
 * @param {string} key
 */
function inScope(run, key) {
  return run.scope.includes(key);
}

/**
 * The first worktree on that branch, or null.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} name
 */
async function branchRecord(ctx, repo, name) {
  return (await wtList(ctx, repo)).find((wt) => wt.branch === `refs/heads/${name}`) ?? null;
}

/**
 * The repo's worktree record folder of that id, or null.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} id
 */
async function recordDir(ctx, repo, id) {
  const r = await git(ctx, repo, ['rev-parse', '--git-common-dir'], { stderr: 'drop' });
  const common = firstLine(r.out);
  return r.code === 0 && common !== '' ? path.join(path.resolve(repo, common), 'worktrees', id) : null;
}

/**
 * Why that worktree is locked, read from its record (git before 2.31 does not list it): 'no reason' for none given.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} worktree
 */
async function lockReason(ctx, repo, worktree) {
  const id = await wtId(ctx, repo, worktree);
  const dir = id === null ? null : await recordDir(ctx, repo, id);
  const reason = dir === null ? '' : firstLine(readText(path.join(dir, 'locked')) ?? '');
  return reason === '' ? 'no reason' : reason;
}

/**
 * The way out for a same-named branch with no marker, no worktree record and no commits of its own; '' for any other
 * branch. git branch -d refuses one with a worktree record, and whether a worktree or commits go is the user's call. A
 * folder or name no shell keeps as it is when quoted is named in a sentence instead of a command.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} name
 */
export async function fixHint(ctx, repo, name) {
  const mark = await git(ctx, repo, ['config', '--get', `branch.${name}.trunk`], { stderr: 'pass' });
  if (firstLine(mark.out) !== '' || (await branchRecord(ctx, repo, name)) !== null) return '';
  const n = await git(ctx, repo, ['rev-list', '--count', `refs/heads/${name}`, '^refs/heads/main'], { stderr: 'drop' });
  if (firstLine(n.out) !== '0') return '';
  const dir = shellArg(show(repo));
  const branch = shellArg(name);
  if (dir === null || branch === null) {
    return ` · fix: delete the branch ${name} with git branch -d in the folder ${show(repo)}, then run open again`;
  }
  return ` · fix: git -C ${dir} branch -d ${branch}, then run open again`;
}

/**
 * Why a same-named branch is no side, from its side state.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @param {import('./core.mjs').SideState} state
 */
export async function notSideWhy(ctx, key, name, state) {
  const repo = repoDir(ctx, key);
  const rec = await branchRecord(ctx, repo, name);
  let why = Object.hasOwn(NOT_SIDE_WHY, state) ? NOT_SIDE_WHY[state] : state;
  if (state === 'bad-marker') {
    const mark = firstLine((await git(ctx, repo, ['config', '--get', `branch.${name}.trunk`], { stderr: 'pass' })).out);
    why = `side branch marker ${mark} is not an ancestor of both the branch and main`;
  }
  if (state === 'elsewhere') why = `worktree outside the side branch spot: ${rec === null ? '' : show(rec.path)}`;
  if (rec !== null && rec.state === 'locked') {
    const reason = await lockReason(ctx, repo, rec.path);
    why += ` · lock reason: ${reason}`;
    if (reason === 'initializing') why += ' (left by a git worktree add that died midway)';
  }
  return why + (await fixHint(ctx, repo, name));
}

/**
 * True when git worktree add would refuse the spot: anything but nothing or an empty folder.
 * @param {string} p
 */
function spotTaken(p) {
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return false;
  }
  if (!st.isDirectory()) return true;
  try {
    return readdirSync(p).length > 0;
  } catch {
    return false;
  }
}

/**
 * @param {OpenRun} run
 * @param {string} key
 * @param {Act} act
 * @param {string} [rec] the record a 'record' act clears
 */
function openAdd(run, key, act, rec = '') {
  run.todo.push({ key, act, rec });
}

/**
 * Adds act for the key when its side spot is free, else stops.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {Act} act
 * @param {string} [rec]
 */
function addAtSpot(ctx, run, key, act, rec) {
  const sp = spot(ctx, key, run.name);
  if (spotTaken(sp)) openStop(ctx, run, key, `something is already at the side branch spot: ${show(sp)}`);
  else openAdd(run, key, act, rec);
}

/**
 * What removing that prunable record would lose: commits its HEAD reflog alone holds and its refs/worktree/ refs
 * (another worktree's own refs show only through its record folder). Each is a stop; whether they go is the user's
 * call.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {string} rec
 */
async function openPrunable(ctx, run, key, rec) {
  const repo = repoDir(ctx, key);
  const id = await wtId(ctx, repo, rec);
  if (id === null) {
    openStop(ctx, run, key, `could not find the worktree record: ${show(rec)}`);
    return;
  }
  for (const h of await reflogOrphans(ctx, repo, id)) {
    openStop(ctx, run, key, `the record of the deleted worktree holds a commit made on a detached HEAD and left behind ${h.slice(0, 12)} — removing the record loses it too. Whether to drop it is the user's call`);
  }
  const dir = await recordDir(ctx, repo, id);
  if (dir === null) return;
  const refs = await git(ctx, repo, [`--git-dir=${dir}`, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/worktree/'], { stderr: 'drop' });
  for (const line of lines(refs.out)) {
    const [ref = '', h = ''] = line.split(' ');
    if (ref !== '') openStop(ctx, run, key, `the record of the deleted worktree holds ${ref} (${h.slice(0, 12)}) — removing the record loses it too. Whether to drop it is the user's call`);
  }
}

/**
 * Stops when branches under <name>/ keep git from making <name>.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {string} repo
 */
async function openNameFree(ctx, run, key, repo) {
  const r = await git(ctx, repo, ['for-each-ref', '--format=%(refname:lstrip=2)', `refs/heads/${run.name}/`], { stderr: 'pass' });
  const sub = lines(r.out).join(' ');
  if (sub !== '') openStop(ctx, run, key, `${run.name}/… branches — with ${sub} there, the branch ${run.name} cannot be made`);
}

/**
 * A repo with no such branch: the name must be free, and a repo of the scope gets the side made.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 */
async function judgeNew(ctx, run, key) {
  await openNameFree(ctx, run, key, repoDir(ctx, key));
  const [h] = await mergeCommits(ctx, key, run.name);
  if (h !== undefined) openStop(ctx, run, key, `name already used — main has 'chore(trunk): merge ${run.name}' ${h.slice(0, 12)}. Add -2 to the plan file name`);
  if (inScope(run, key)) addAtSpot(ctx, run, key, 'create');
}

/**
 * Why the CLAUDE.md in that repo's side worktree, which git does not track, is no stub open may write over.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 */
function notStubWhy(ctx, key, name) {
  return `not the trunk stub: ${show(stubPath(ctx, key, name))} — sessions would edit it instead of the canonical ${show(repoDir(ctx, key))}/CLAUDE.md. Move the edited lines there, delete it, then run open again`;
}

/**
 * True when main's tip tracks the repo's CLAUDE.md.
 * @param {Ctx} ctx
 * @param {string} key
 */
async function mainTracksRules(ctx, key) {
  return (await git(ctx, repoDir(ctx, key), ['cat-file', '-e', 'refs/heads/main:CLAUDE.md'], { stderr: 'drop' })).code === 0;
}

/**
 * The command that untracks CLAUDE.md in one folder, or where to run it when the path cannot be quoted.
 * @param {string} dir a shown path
 */
function untrackHow(dir) {
  const q = shellArg(dir);
  return q === null ? `git rm --cached CLAUDE.md in the folder ${dir}` : `git -C ${q} rm --cached CLAUDE.md`;
}

/**
 * Why a unit repo whose CLAUDE.md git tracks cannot hold the stub, and the way out: untracked on main first, so the
 * main checkout keeps its file; a side made before that commit needs the same in its worktree. When only the side
 * branch tracks it (a stub committed there), the way out is in the side worktree alone.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @param {boolean} side true when the side worktree is there
 * @returns {Promise<string>}
 */
export async function trackedStubWhy(ctx, key, name, side) {
  const need = 'a side worktree needs it git-ignored to hold the trunk stub';
  if (side && !(await mainTracksRules(ctx, key))) {
    const at = show(spot(ctx, key, name));
    return `CLAUDE.md is tracked on the side branch in ${at} — ${need}. Untrack it there (${untrackHow(at)}, a CLAUDE.md line in .gitignore, one commit), then run open again`;
  }
  const repo = show(repoDir(ctx, key));
  const then = side ? `, then the same in the side worktree ${show(spot(ctx, key, name))}` : '';
  return `CLAUDE.md is tracked in ${repo} — ${need}. Untrack it on main (${untrackHow(repo)}, a CLAUDE.md line in .gitignore, one commit)${then}, then run open again`;
}

/**
 * A repo whose side is there: it is taken up, unless (in an umbrella) git tracks its CLAUDE.md or its stub was edited.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 */
async function judgeSide(ctx, run, key) {
  if (ctx.mode === 'umbrella') {
    if (await stubTracked(ctx, key, run.name)) openStop(ctx, run, key, await trackedStubWhy(ctx, key, run.name, true));
    else if (stubState(ctx, key, run.name) === 'foreign') openStop(ctx, run, key, notStubWhy(ctx, key, run.name));
  }
  openAdd(run, key, 'resume');
}

/**
 * A repo whose side folder was deleted by hand: its record goes first, unless it holds work.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 */
async function judgePrunable(ctx, run, key) {
  const wt = await branchRecord(ctx, repoDir(ctx, key), run.name);
  const rec = wt === null ? '' : wt.path;
  await openPrunable(ctx, run, key, rec);
  addAtSpot(ctx, run, key, 'record', rec);
}

/**
 * One repo, by its side state.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 */
async function judgeRepo(ctx, run, key) {
  const state = await sideState(ctx, key, run.name);
  if (state === 'none') await judgeNew(ctx, run, key);
  else if (state === 'side') await judgeSide(ctx, run, key);
  else if (state === 'half-made') addAtSpot(ctx, run, key, 'worktree');
  else if (state === 'prunable') await judgePrunable(ctx, run, key);
  else openStop(ctx, run, key, `same-named branch that is not a side branch — ${await notSideWhy(ctx, key, run.name, state)}`);
}

/**
 * The umbrella's own checks: each repo of the side has a unit folder name its stub can import and, where the side is
 * made from main, a CLAUDE.md git does not track there; the side folder holds no docs of its own.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 */
async function judgeUmbrella(ctx, run) {
  for (const { key, act } of run.todo) {
    const folder = `${ctx.umb}-${key}`;
    if (!UNIT_FOLDER.test(folder)) {
      openStop(ctx, run, key, `unit folder name cannot be imported — ${folder} holds a character outside A-Z a-z 0-9 . _ - and space`);
    }
    if (act === 'create' && (await mainTracksRules(ctx, key))) openStop(ctx, run, key, await trackedStubWhy(ctx, key, run.name, false));
  }
  const root = show(ctx.root);
  for (const fault of sideFolderFaults(ctx, run.name)) {
    openStop(ctx, run, '.', `stray copy in the side folder: ${show(fault.path)} — docs live only in ${root}/docs and ${root}/CONTEXT.md. Move what was written there, delete it, then run open again`);
  }
}

/**
 * Steps 5 and 6: every repo, the umbrella's docs git too, judged before anything is made. The repos of the side are the
 * scope and every repo already holding the branch (merge picks repos by the branch, not by the scope).
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {Promise<boolean>} false once stopped
 */
async function openJudge(ctx, run) {
  const ignored = await git(ctx, ctx.root, ['check-ignore', '-q', '.worktrees/'], { stderr: 'pass' });
  if (ignored.code !== 0) {
    openStop(ctx, run, '.', `.worktrees/ not ignored — ${show(ctx.root)}/.gitignore needs a .worktrees/ line`);
    return false;
  }
  if (ctx.mode === 'umbrella') {
    if (await hasBranch(ctx, ctx.root, run.name)) {
      openStop(ctx, run, '.', `same-named branch that is not a side branch — the umbrella docs git holds no side branch${await fixHint(ctx, ctx.root, run.name)}`);
    }
    await openNameFree(ctx, run, '.', ctx.root);
  }
  for (const key of ctx.keys) await judgeRepo(ctx, run, key);
  if (ctx.mode === 'umbrella') await judgeUmbrella(ctx, run);
  return !run.stopped;
}

/**
 * True when anything at p or below it, entries named .git left out, changed after since (ms). Links are not followed.
 * @param {string} p
 * @param {number} since
 * @returns {boolean}
 */
function changedSince(p, since) {
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return false;
  }
  if (st.mtimeMs > since) return true;
  if (!st.isDirectory()) return false;
  let names;
  try {
    names = readdirSync(p);
  } catch {
    return false;
  }
  return names.some((n) => n !== '.git' && changedSince(path.join(p, n), since));
}

/**
 * True when the side saw a commit of its own, or its worktree a file change, in the last 30 minutes.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 */
export async function recent(ctx, key, name) {
  const r = await git(ctx, repoDir(ctx, key), ['log', '-1', '--format=%ct', `refs/heads/${name}`, '^refs/heads/main'], { stderr: 'drop' });
  const t = firstLine(r.out);
  if (t !== '' && Math.floor(Date.now() / 1000) - Number(t) < RECENT_S) return true;
  return changedSince(spot(ctx, key, name), Date.now() - RECENT_S * 1000);
}

/**
 * Runs git in that repo; a failure stops open, and a rerun picks up.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {string} what
 * @param {string[]} args
 */
async function openGit(ctx, run, key, what, args) {
  const r = await git(ctx, repoDir(ctx, key), args, { stderr: 'merge' });
  if (r.code === 0) return true;
  openStop(ctx, run, key, `${what} failed — ${firstLine(r.out)} · fix it, then rerun open to resume`);
  return false;
}

/**
 * The branch from main, its marker and its worktree.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 */
async function makeSide(ctx, run, key) {
  const { name } = run;
  const sp = spot(ctx, key, name);
  if (!(await openGit(ctx, run, key, 'git branch', ['branch', name, 'refs/heads/main']))) return false;
  const start = firstLine((await git(ctx, repoDir(ctx, key), ['rev-parse', `refs/heads/${name}`], { stderr: 'pass' })).out);
  if (!(await openGit(ctx, run, key, 'side branch marker', ['config', `branch.${name}.trunk`, start]))) return false;
  if (!(await openGit(ctx, run, key, 'git worktree add', ['worktree', 'add', '-q', sp, name]))) return false;
  out(ctx.io, `${key}: created — branch ${name} · side branch marker ${start.slice(0, 12)} · worktree ${show(sp)}`);
  return true;
}

/**
 * One repo's part of step 7.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {Todo} item
 */
async function makeOne(ctx, run, { key, act, rec }) {
  const { name } = run;
  const sp = spot(ctx, key, name);
  if (act === 'create') return makeSide(ctx, run, key);
  if (act === 'resume') {
    const busy = (await recent(ctx, key, name))
      ? ' · recent activity (a commit or file change in the last 30 minutes): another session may be working in this side branch'
      : '';
    out(ctx.io, `${key}: resumed — ${show(sp)}${busy}`);
    return true;
  }
  if (act === 'record' && !(await openGit(ctx, run, key, "clearing the deleted worktree's record", ['worktree', 'remove', rec]))) return false;
  if (!(await openGit(ctx, run, key, 'git worktree add', ['worktree', 'add', '-q', sp, name]))) return false;
  out(ctx.io, act === 'record'
    ? `${key}: cleared the deleted worktree's record and added only the worktree — ${show(sp)}`
    : `${key}: added only the worktree — ${show(sp)}`);
  return true;
}

/**
 * Step 7: branches, markers and worktrees, by the short name from refs/heads/main.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {Promise<boolean>} false once stopped
 */
async function openMake(ctx, run) {
  for (const item of run.todo) if (!(await makeOne(ctx, run, item))) return false;
  return true;
}

/**
 * The fs code and path of a file system error (one naming its syscall); null for any other throw.
 * @param {unknown} e
 * @returns {{code: string, path: string|null}|null}
 */
function fsFault(e) {
  const f = /** @type {{syscall?: unknown, code?: unknown, path?: unknown}|null|undefined} */ (e);
  if (typeof f?.syscall !== 'string' || typeof f.code !== 'string') return null;
  return { code: f.code, path: typeof f.path === 'string' ? f.path : null };
}

/**
 * Runs a file step of open once the worktrees exist. A file system error becomes the stop reason, naming the path it
 * names (else file) and its code: a rerun picks up. Any other throw is a bug and propagates.
 * @param {string} what
 * @param {string} file
 * @param {() => void} step
 * @returns {string|null} the stop reason, or null when the step ran
 */
function fileStep(what, file, step) {
  try {
    step();
    return null;
  } catch (e) {
    const fault = fsFault(e);
    if (fault === null) throw e;
    return `${what} failed — ${show(fault.path ?? file)} (${fault.code}) · fix it, then rerun open to resume`;
  }
}

/**
 * Writes a stub: a new one never over a file that is there, a moved umbrella's through a temp file renamed over it.
 * @param {string} p
 * @param {string} text
 * @param {boolean} fresh
 */
function writeStub(p, text, fresh) {
  if (fresh) {
    writeFileSync(p, text, { flag: 'wx' });
    return;
  }
  writeFileSync(`${p}.new`, text);
  renameSync(`${p}.new`, p);
}

/**
 * Step 8 in one repo: the stub written where none is, or again where the umbrella moved. A file git tracks there, or
 * one that is no stub (a worktree just made checked it out, a hook wrote it), is never written over.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @returns {Promise<{made: boolean, why: string|null}>} whether a stub was written, and the stop reason or null
 */
async function stubStep(ctx, run, key) {
  const state = stubState(ctx, key, run.name);
  if (state === 'stub') return { made: false, why: null };
  if (await stubTracked(ctx, key, run.name)) return { made: false, why: await trackedStubWhy(ctx, key, run.name, true) };
  if (state === 'foreign') return { made: false, why: notStubWhy(ctx, key, run.name) };
  const p = stubPath(ctx, key, run.name);
  const why = fileStep('stub write', p, () => writeStub(p, stubText(ctx, key, run.name), state === 'absent'));
  return { made: why === null, why };
}

/**
 * Step 8 (umbrella): each repo worktree of the side gets its stub. A repo that cannot take one stops open after the
 * stubs written so far are named.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {Promise<boolean>} false once stopped
 */
export async function openStubs(ctx, run) {
  if (ctx.mode !== 'umbrella') return true;
  const made = [];
  let failed = null;
  for (const { key } of run.todo) {
    const step = await stubStep(ctx, run, key);
    if (step.made) made.push(posixKey(ctx.root, stubPath(ctx, key, run.name)));
    if (step.why !== null) {
      failed = { key, why: step.why };
      break;
    }
  }
  if (made.length > 0) out(ctx.io, `Stubs written: ${made.join(' · ')}`);
  if (failed === null) return true;
  openStop(ctx, run, failed.key, failed.why);
  return false;
}

/**
 * Copies a file with its mode (POSIX) and times, never over one that is there. A copy whose mode or times could not
 * be set is removed again, so a rerun copies it in full.
 * @param {string} src
 * @param {string} dst
 */
function copyKept(src, dst) {
  mkdirSync(path.dirname(dst), { recursive: true });
  copyFileSync(src, dst, constants.COPYFILE_EXCL);
  try {
    const st = statSync(src);
    if (!isWin) chmodSync(dst, st.mode & 0o7777);
    utimesSync(dst, st.atime, st.mtime);
  } catch (e) {
    rmSync(dst, { force: true });
    throw e;
  }
}

/**
 * One repo's env copies: made and kept get the root-relative paths. A copy that fails ends the repo's copies.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @param {string} key
 * @param {{made: string[], kept: string[]}} paths
 * @returns {Promise<string|null>} the stop reason, or null when every copy was made
 */
async function envOfRepo(ctx, run, key, { made, kept }) {
  const repo = repoDir(ctx, key);
  const sp = spot(ctx, key, run.name);
  const r = await git(ctx, repo, ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--', ...ENV_SPECS], { stderr: 'pass' });
  for (const file of zSplit(r.out)) {
    // git lists a nested repo, the side worktree itself among them, as one folder entry no pathspec excludes.
    if (file.endsWith('/')) continue;
    const parts = file.split('/');
    const dst = path.join(sp, ...parts);
    if (isThere(dst)) continue;
    const shown = `${posixKey(ctx.root, sp)}/${file}`;
    const ignored = await git(ctx, sp, ['check-ignore', '-q', '--', file], { stderr: 'pass' });
    if (ignored.code !== 0) {
      kept.push(shown);
      continue;
    }
    const why = fileStep('env copy', dst, () => copyKept(path.join(repo, ...parts), dst));
    if (why !== null) return why;
    made.push(shown);
  }
  return null;
}

/**
 * A new worktree has none of the main checkout's ignored files, so a dev server or e2e that reads .env* fails to start
 * there. Each repo of the side gets the ignored .env* files of its main checkout that it lacks, only where the worktree
 * ignores that path too. Only paths are printed, never a value. tidy keeps a worktree whose copy no longer matches.
 * A copy that fails stops open after the copies made so far are named.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 * @returns {Promise<boolean>} false once stopped
 */
export async function openEnv(ctx, run) {
  /** @type {{made: string[], kept: string[]}} */
  const paths = { made: [], kept: [] };
  let failed = null;
  for (const { key } of run.todo) {
    const why = await envOfRepo(ctx, run, key, paths);
    if (why !== null) {
      failed = { key, why };
      break;
    }
  }
  if (paths.made.length > 0) out(ctx.io, `env copied: ${paths.made.join(' · ')}`);
  if (paths.kept.length > 0) out(ctx.io, `env not copied (the side worktree does not ignore it): ${paths.kept.join(' · ')}`);
  if (failed === null) return true;
  openStop(ctx, run, failed.key, failed.why);
  return false;
}

/**
 * @param {OpenRun} run
 * @param {string} key
 */
function openHas(run, key) {
  return run.todo.some((item) => item.key === key);
}

/**
 * The line for repo a whose gates read its sibling b, when only one of the two is on the side; else null.
 * @param {OpenRun} run
 * @param {string} a
 * @param {string} b
 */
function siblingNote(run, a, b) {
  if (openHas(run, a) && !openHas(run, b)) return `Note: ${a}'s sibling checks SKIP here and run at merge ②. To change ${b}, open ${b} in this side branch too`;
  if (openHas(run, b) && !openHas(run, a)) return `Note: to change ${b}, open ${a} in this side branch too`;
  return null;
}

/**
 * (umbrella) A repo whose gate files read ../<umbrella>-<unit>/ of a sibling, with only one of the two on the side,
 * gets one line.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 */
export function openNotices(ctx, run) {
  if (ctx.mode !== 'umbrella') return;
  for (const a of ctx.keys) {
    const texts = SIBLING_FILES.map((file) => readText(path.join(repoDir(ctx, a), file))).filter((text) => text !== null);
    for (const b of ctx.keys) {
      const note = b === a || !texts.some((text) => text.includes(`../${ctx.umb}-${b}/`)) ? null : siblingNote(run, a, b);
      if (note !== null) out(ctx.io, note);
    }
  }
}

/**
 * True when core.longpaths is set true in the repo's own config files; the value trunk passes on its git command line
 * does not count.
 * @param {Ctx} ctx
 * @param {string} repo
 */
async function longPathsOn(ctx, repo) {
  const r = await git(ctx, repo, ['config', '--bool', '--show-origin', '--get-all', 'core.longpaths'], { stderr: 'drop' });
  const values = lines(r.out).filter((line) => line !== '' && !line.startsWith('command line:'))
    .map((line) => line.slice(line.lastIndexOf('\t') + 1));
  return values.length > 0 && values[values.length - 1] === 'true';
}

/**
 * (win32) Side worktrees sit deep below the root, past the 260-character path limit git keeps without core.longpaths:
 * one note per repo of the side where it is off. User config is never changed.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 */
async function longPathsNote(ctx, run) {
  if (!isWin) return;
  for (const { key } of run.todo) {
    const repo = repoDir(ctx, key);
    if (await longPathsOn(ctx, repo)) continue;
    const dir = shellArg(show(repo));
    const fix = dir === null
      ? `set it with git config core.longpaths true in the folder ${show(repo)}`
      : `git -C ${dir} config core.longpaths true`;
    out(ctx.io, `Note: core.longpaths is off in ${show(repo)} — git commands in the side worktree can fail on long paths: ${fix}`);
  }
}

/**
 * What earlier work left: commits and stashes no plan will merge, closed sides not tidied.
 * @param {Ctx} ctx
 * @param {import('./scan.mjs').Scan} scan
 */
async function entryLeft(ctx, scan) {
  const missing = shortMissing(scan);
  const rows = await tidyRows(ctx, scan);
  const ok = rows.filter((row) => row.ok).map((row) => row.name).join(', ');
  const kept = rows.filter((row) => !row.ok).map((row) => row.name).join(', ');
  const parts = [...(ok === '' ? [] : [`can remove ${ok}`]), ...(kept === '' ? [] : [`kept ${kept}`])];
  if (missing.length === 0 && parts.length === 0) {
    out(ctx.io, 'Left from earlier milestones: none');
    return;
  }
  out(ctx.io, 'Left from earlier milestones');
  for (const line of missing) out(ctx.io, `  ${line}`);
  if (parts.length > 0) out(ctx.io, `  To tidy: ${parts.join(' · ')} (node scripts/trunk.mjs tidy)`);
}

/**
 * The ledger ids the plan names with their state cells: a closed one is seen before it is redone.
 * @param {Ctx} ctx
 * @param {string} plan
 */
function entryLedger(ctx, plan) {
  const rows = ledgerIds(ctx, plan);
  if (rows.length === 0) {
    out(ctx.io, 'Ledger: no ID this plan points to');
    return;
  }
  for (const row of rows.slice(0, ENTRY_LEDGER_CAP)) out(ctx.io, `Ledger ${row.id}: ${row.state}`);
  if (rows.length > ENTRY_LEDGER_CAP) out(ctx.io, `Ledger, ${rows.length - ENTRY_LEDGER_CAP} more — node scripts/trunk.mjs status`);
}

/**
 * What to see before a side opens, never saved: this milestone and its sides, what earlier ones left, every open side,
 * the plan's ledger ids with their closing lines, the stale facts. It reuses the short map's lines; at most 40 lines.
 * @param {Ctx} ctx
 * @param {string} plan
 */
export async function entryScreen(ctx, plan) {
  out(ctx.io, 'Entry — what to see before opening (not saved)');
  const scan = await mapLoad(ctx);
  say(ctx, shortMilestones(scan));
  say(ctx, shortBundle(scan));
  await entryLeft(ctx, scan);
  say(ctx, await shortOpen(ctx, scan));
  entryLedger(ctx, plan);
  out(ctx.io, shortFooter(ctx, scan));
}

/**
 * The side folder, each repo's worktree and the plan's absolute path, last.
 * @param {Ctx} ctx
 * @param {OpenRun} run
 */
function openReport(ctx, run) {
  out(ctx.io, `Side branch folder: ${show(path.join(ctx.root, '.worktrees', run.name))}`);
  for (const { key } of run.todo) {
    const sp = show(spot(ctx, key, run.name));
    out(ctx.io, ctx.mode === 'single' ? `Worktree: ${sp}` : `Worktree ${key}: ${sp}`);
  }
  out(ctx.io, `plan: ${show(run.plan)}`);
}

/**
 * Opens the plan's side branch: a branch and a worktree of the same name in each repo of the side.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {Promise<number>}
 */
export async function cmdOpen(ctx, name) {
  out(ctx.io, `trunk.mjs open · ${show(ctx.root)}`);
  refusePlace(ctx);
  refuseHeavy(ctx);
  await openNameOk(ctx, name);
  takeLockOrRefuse(ctx, `open ${name}`);
  /** @type {OpenRun} */
  const run = { name, stopped: false, plan: '', scope: [], todo: [] };
  if (!openPlan(ctx, run)) return 1;
  await entryScreen(ctx, run.plan);
  if (!openScope(ctx, run) || !(await openJudge(ctx, run)) || !(await openMake(ctx, run))) return 1;
  if (!(await openStubs(ctx, run)) || !(await openEnv(ctx, run))) return 1;
  openNotices(ctx, run);
  await longPathsNote(ctx, run);
  openReport(ctx, run);
  return 0;
}
