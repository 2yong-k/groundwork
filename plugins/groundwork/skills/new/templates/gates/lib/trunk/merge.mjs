// @ts-check
// trunk.mjs merge <name> [--partial]: steps 1, 2, 5, 6 and 8, the merge record and the report; steps 3, 4 and 7 are in
// integrate.mjs. main moves only in step 6, so a stop before it changes nothing. Also trunk.mjs's main, which reads the
// arguments and runs one command. Importing it runs nothing.
import { appendFileSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SetupError } from '../proc.mjs';
import { byteCompare, lines } from '../text.mjs';
import { git, gitEnvOf, gitFile, zSplit } from './git.mjs';
import {
  Interrupted, TrunkExit, err, exitCodeFor, makeIo, onExit, openLog, out, pending, runExit, shellArg, watchSignals,
} from './io.mjs';
import { isWslUnc, samePath, show } from './paths.mjs';
import { sleep } from './spawn.mjs';
import {
  ahead, firstLine, hasBranch, inProgress, milestoneGate, openBoxes, planField, planFor, readText, recRaised,
  refuseHeavy, refusePlace, removeRetried, renameRetried, repoDir, reviewHash, sideFolderFaults, sideState, spot,
  stubPath, stubState, stubTracked, takeLockOrRefuse, trunkInit, wtFaults, wtList,
} from './core.mjs';
import { atSpot, cmdLedger, cmdLedgerNext, msScan, scanMerges, scanTables, suspects } from './scan.mjs';
import { cmdTidy } from './tidy.mjs';
import { cmdMap, cmdShort, cmdStatus, mapRefreshIfOpen } from './map.mjs';
import { cmdOpen, fixHint, notSideWhy, openNameOk, trackedStubWhy } from './open.mjs';
import { DOCS_KEY, batchKeys, docsGate, gateBatch, gateVerdict, integrate, tmpClear } from './integrate.mjs';

// Tries of a git command that fails on another session's index.lock, a second apart.
const LOCK_TRIES = 5;
const LOCK_WAIT_MS = 1000;
/** @type {Record<'raised'|'half'|'stopped', number>} */
const RAISE_CODES = { raised: 0, half: 3, stopped: 1 };

const HELP = [
  'Usage: node scripts/trunk.mjs [command]  (run it from the root; never wrap it in heavy.mjs)',
  '  (none)                    the short map',
  "  status                    each side branch's repos and commits",
  '  map                       writes the map HTML, prints its path, and opens it in Weft when the weft CLI is there',
  "  open <name>               opens the plan's side branch: a branch and a worktree of the same name in each repo",
  '  merge <name> [--partial]  merges into main after two checks (nothing left out, nothing broken)',
  '  tidy                      removes the clean side branches whose plan is closed and that are all in',
  '  ledger                    the open rows of docs/ledger.md, then their count',
  '  ledger next <PREFIX>      the next free <PREFIX>-<n> from the ledger, docs/archive/ and every commit body',
  '  help                      this text',
  'Exit codes: 0 done · 1 stopped by a check · 2 usage error or refused to run · 3 half merged',
].join('\n');

/** @typedef {import('./core.mjs').Ctx} Ctx */
/** @typedef {import('./integrate.mjs').Run} Run */
/** @typedef {import('./integrate.mjs').GateRow} GateRow */

/** @param {string} line a record line '<key> <old main> <temp tip>' */
const firstWord = (line) => line.split(' ')[0];

/**
 * @param {string} p
 * @returns {import('node:fs').Stats|null} its lstat, or null when nothing is there
 */
function lstatOf(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/**
 * @param {Date} d
 * @returns {string} the local time as YYYYmmdd-HHMMSS
 */
function logStamp(d) {
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

/**
 * A new merge of name: nothing found yet. stop prints 'Stop: <key>: <reason>'; the run goes on checking, so every
 * reason is printed before the merge ends.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {boolean} partial
 * @returns {Run}
 */
function newRun(ctx, name, partial) {
  /** @type {Run} */
  const run = {
    name,
    partial,
    plan: '',
    review: '',
    side: [],
    merge: [],
    marks: new Map(),
    counts: new Map(),
    notes: [],
    tag: '',
    tmp: false,
    stopped: false,
    intBase: new Map(),
    intTip: new Map(),
    stop(key, reason) {
      out(ctx.io, `Stop: ${key}: ${reason}`);
      run.stopped = true;
    },
  };
  return run;
}

/**
 * The words of one broken side worktree condition (a wtFaults item).
 * @param {string} fault
 * @param {string} name
 */
function wtFaultText(fault, name) {
  if (fault === 'head') {
    return `HEAD is not refs/heads/${name} (detached or another branch) — commits made on a detached HEAD vanish when the worktree is removed`;
  }
  if (fault.startsWith('op:')) return `operation ${fault.slice('op:'.length)} in progress`;
  if (fault === 'dirty') return 'uncommitted changes or untracked files';
  if (fault.startsWith('stash:')) return `stash of this branch: ${fault.slice('stash:'.length)}`;
  if (fault.startsWith('loose-stash:')) {
    return `branchless stash ${fault.slice('loose-stash:'.length)} — whether to move it with git stash branch or drop it is the user's call`;
  }
  return fault;
}

/**
 * From here on every line goes to the log as well, and err() lines go to stdout: the log holds the run in order. A
 * reader of the output that goes away (merge x | head) does not stop the run; the log stays complete.
 * @param {Ctx} ctx
 * @param {Run} run
 */
function mergeLog(ctx, run) {
  run.tag = `${run.name.replaceAll('/', '_')}-${logStamp(new Date())}`;
  const dir = path.join(ctx.stateDir, 'logs');
  const log = path.join(dir, `merge-${run.tag}.log`);
  mkdirSync(dir, { recursive: true });
  appendFileSync(log, `trunk.mjs merge · ${show(ctx.root)}\n`);
  openLog(ctx.io, log);
  out(ctx.io, `Log: ${show(log)}`);
}

/**
 * Sets the run's plan: the one plan whose head names the side, or a stop for none or two and more.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {boolean} false once stopped
 */
function planOne(ctx, run) {
  const plans = planFor(ctx, run.name);
  if (plans.length === 1) {
    [run.plan] = plans;
    return true;
  }
  run.stop('.', plans.length === 0
    ? `no plan — no plan in docs/plans/ or docs/archive/ has 'Side branch: ${run.name}' in its head`
    : `two or more plans — ${plans.map(show).join(' ')}`);
  return false;
}

/**
 * Step 2, the plan head, read from the root's working tree: one plan, not dropped or superseded, no Waiting: or On
 * hold:, the milestone check and, unless --partial, no open box.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {boolean} false when there is no single plan to read or it is dropped
 */
function mergePlan(ctx, run) {
  if (!planOne(ctx, run)) return false;
  // Dropped or replaced work never goes to main without the user. A plan closed as done before its merge passes.
  const state = planField(run.plan, 'state')[0] ?? '';
  if (/^(dropped|superseded)/.test(state)) {
    run.stop('.', `plan closed — ${show(run.plan)} (${state}). Dropped or superseded work is not merged. Whether to drop the side branch or reopen the plan is the user's call`);
    return false;
  }
  run.review = planField(run.plan, 'review').join('\n');
  holdStops(run, 'merge once the wait is lifted', 'merge once the hold is removed');
  const late = milestoneGate(ctx, run.plan);
  if (late !== null) run.stop('.', late);
  const open = openBoxes(readText(run.plan) ?? '');
  if (!run.partial && open !== 0) {
    run.stop('.', `${open} open task(s) (a code block that never closes counts as one too) — the final merge comes at 0 open tasks. To ship what is done so far first, --partial`);
  }
  return true;
}

/**
 * Stops on the first Waiting: and the first On hold: field of the plan head, read from the working tree.
 * @param {Run} run
 * @param {string} waitWhy what the stop line says after the Waiting: value
 * @param {string} holdWhy what it says after the On hold: value
 */
function holdStops(run, waitWhy, holdWhy) {
  const wait = planField(run.plan, 'wait')[0] ?? '';
  if (wait !== '') run.stop('.', `Waiting: ${wait} — ${waitWhy}`);
  const hold = planField(run.plan, 'hold')[0] ?? '';
  if (hold !== '') run.stop('.', `On hold: ${hold} — ${holdWhy}`);
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @returns {Promise<string>} what the repo's main checkout HEAD names, or detached
 */
async function checkoutHead(ctx, repo) {
  const r = await git(ctx, repo, ['symbolic-ref', '-q', 'HEAD'], { stderr: 'pass' });
  return r.code === 0 ? firstLine(r.out) : 'detached';
}

/**
 * Steps 2 and 5, one side repo: its side worktree conditions and, in an umbrella, its worktree CLAUDE.md. That file
 * passes when it is the stub open writes, absent, or the stub written before the umbrella moved; anything else (an
 * edited stub, a copy, a link) is what a session edited instead of the canonical file, and it stays where it is. One
 * git tracks is the repo's own rules file: the way out untracks it, as deleting it would take it off main.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 */
async function worktreeStops(ctx, run, key) {
  for (const fault of await wtFaults(ctx, spot(ctx, key, run.name), run.name)) {
    run.stop(key, `worktree ${wtFaultText(fault, run.name)}`);
  }
  if (ctx.mode !== 'umbrella' || stubState(ctx, key, run.name) !== 'foreign') return;
  if (await stubTracked(ctx, key, run.name)) {
    run.stop(key, await trackedStubWhy(ctx, key, run.name, true));
    return;
  }
  const stub = stubPath(ctx, key, run.name);
  run.stop(key, `CLAUDE.md not the trunk stub: ${show(stub)} — a session may have edited it instead of the canonical ${show(repoDir(ctx, key))}/CLAUDE.md. Move the edited lines to the canonical one and delete it; open writes the stub again`);
}

/**
 * Steps 2 and 5, an umbrella: the side folder holds no docs or CONTEXT.md of its own. One there is what a session in a
 * repo worktree wrote through ../docs or ../CONTEXT.md, which the umbrella never sees; it stays where it is, so nothing
 * written there is lost.
 * @param {Ctx} ctx
 * @param {Run} run
 */
function sideFolderStops(ctx, run) {
  if (ctx.mode !== 'umbrella') return;
  const root = show(ctx.root);
  for (const fault of sideFolderFaults(ctx, run.name)) {
    run.stop('.', `stray copy in the side folder: ${show(fault.path)} — a session wrote there instead of ${root}/docs or ${root}/CONTEXT.md. Move what was written there and delete it, then run merge again`);
  }
}

/**
 * Step 2, what every side repo must hold, with side commits or without: the side worktree conditions (and in an
 * umbrella its stub), in a single repo no change to the docs only main edits (a three-dot diff: two dots would blame
 * the side for docs main added after the side merged main), and the main checkout on main.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 */
async function sideRepoChecks(ctx, run, key) {
  const repo = repoDir(ctx, key);
  await worktreeStops(ctx, run, key);
  if (ctx.mode === 'single') {
    const r = await git(ctx, repo, ['diff', '--name-only', '-z', `refs/heads/main...refs/heads/${run.name}`, '--', 'docs/', 'CLAUDE.md', 'CONTEXT.md'], { stderr: 'pass' });
    const docs = zSplit(r.out);
    if (docs.length > 0) run.stop(key, `docs only main edits — the side branch edited ${docs.join(' ')}. Edit docs in the main checkout`);
  }
  const head = await checkoutHead(ctx, repo);
  if (head !== 'refs/heads/main') run.stop(key, `main checkout HEAD is ${head} — it must be refs/heads/main`);
}

/**
 * Step 2, a repo with side commits: its review hash once in the side line, resolving, and the side's tip now. Step 3
 * merges that hash, not the branch.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 */
async function reviewCheck(ctx, run, key) {
  const repo = repoDir(ctx, key);
  const hashes = reviewHash(run.plan, key);
  if (hashes.length !== 1) {
    const form = key === '.' ? '<hash>' : `${key}@<hash>`;
    run.stop(key, hashes.length === 0
      ? `no review mark — once the review is clean, write 'Review: ${form}' in the side branch line`
      : `review mark twice — ${hashes.join(' ')}`);
    return;
  }
  const [hash] = hashes;
  const resolved = await git(ctx, repo, ['rev-parse', '-q', '--verify', `${hash}^{commit}`], { stderr: 'pass' });
  if (resolved.code !== 0) {
    run.stop(key, `review mark does not resolve — ${hash}`);
    return;
  }
  const full = firstLine(resolved.out);
  const tip = firstLine((await git(ctx, repo, ['rev-parse', `refs/heads/${run.name}`], { stderr: 'pass' })).out);
  if (full !== tip) {
    run.stop(key, `review mark differs from the side branch tip — mark ${full.slice(0, 12)}, tip ${tip.slice(0, 12)}. Review the changed range, fix the mark, then run again`);
    return;
  }
  run.marks.set(key, full);
}

/**
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @returns {Promise<boolean>} true when a live worktree on a detached HEAD sits at that side spot
 */
async function detachedAtSpot(ctx, key, name) {
  return (await wtList(ctx, repoDir(ctx, key))).some((wt) => wt.state === 'ok' && wt.branch === '-' && atSpot(ctx, wt.path, key, name));
}

/**
 * Umbrella: the docs git holds no side branch; the keys the plan's scope names (every repo for all).
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<string[]>}
 */
async function umbrellaScope(ctx, run) {
  if (await hasBranch(ctx, ctx.root, run.name)) {
    run.stop('.', `same-named branch that is not a side branch — the umbrella docs git holds no side branch${await fixHint(ctx, ctx.root, run.name)}`);
  }
  const units = (planField(run.plan, 'scope')[0] ?? '').split(/[+ \t]/).filter((unit) => unit !== '');
  return units.includes('all') ? [...ctx.keys] : units;
}

/**
 * One repo of step 2: a side, its checks, and its side commits and review hash when it has any.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 * @param {string[]} scope
 */
async function sideRepo(ctx, run, key, scope) {
  const { name } = run;
  if (!(await hasBranch(ctx, repoDir(ctx, key), name))) {
    if (scope.includes(key)) run.notes.push(`${key}: no branch — in the scope, but it has no branch of this name, so it is not merged (reported only)`);
    return;
  }
  run.side.push(key);
  let state = await sideState(ctx, key, name);
  // A side worktree on a detached HEAD has no branch to be found by, so sideState sees no worktree; it is the side's
  // own worktree with a broken condition.
  if (state === 'half-made' && (await detachedAtSpot(ctx, key, name))) state = 'side';
  if (state !== 'side') {
    run.stop(key, `same-named branch that is not a side branch — ${await notSideWhy(ctx, key, name, state)}`);
    return;
  }
  await sideRepoChecks(ctx, run, key);
  const n = await ahead(ctx, key, name);
  if (!(Number(n) > 0)) return;
  run.merge.push(key);
  run.counts.set(key, n);
  await reviewCheck(ctx, run, key);
}

/**
 * Step 2: the side's repos come from git, by the branch name, never by the scope, so none is left out; every repo
 * holding a branch of that name must hold a side. A scope repo without the branch is only reported.
 * @param {Ctx} ctx
 * @param {Run} run
 */
async function mergeSides(ctx, run) {
  const scope = ctx.mode === 'umbrella' ? await umbrellaScope(ctx, run) : [];
  sideFolderStops(ctx, run);
  for (const key of ctx.keys) await sideRepo(ctx, run, key, scope);
}

/**
 * The repo tables of a scan, without the side rows: what the merge-commit and suspect lookups read.
 * @param {Ctx} ctx
 * @returns {Promise<import('./scan.mjs').Scan>}
 */
async function tablesScan(ctx) {
  /** @type {Map<string, import('./git.mjs').GitResult>} */
  const cache = new Map();
  const { plans, repos } = await scanTables(ctx, cache);
  return { cache, ms: msScan(ctx), plans, repos, sides: [], warnings: [] };
}

/**
 * End of step 2, no repo has side commits. A merge record, or a merge commit of the name on a side repo's main
 * first-parent line, means all of it is in already; else there is nothing to merge, shown with any suspect commit of the
 * side on main.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} true when all of it is in
 */
async function mergeNothing(ctx, run) {
  const { name } = run;
  const allIn = async () => {
    await recClear(ctx, name);
    out(ctx.io, `Already all in — every side branch commit of ${name} is on main`);
    return true;
  };
  if (existsSync(recFile(ctx, name))) return allIn();
  const scan = await tablesScan(ctx);
  if (run.side.some((key) => scan.repos.some((table) => table.key === key && scanMerges(table, name).length > 0))) return allIn();
  out(ctx.io, 'No commits to merge — 0 side branch commits, and neither a record of this name nor a merge commit of it on main');
  for (const { key, commit } of await suspects(ctx, scan, name)) {
    out(ctx.io, `  Suspect: ${key} ${commit} — a commit with 'Ref: ${name}' is on main. Check whether side branch work was committed on main`);
  }
  return false;
}

/**
 * @param {Ctx} ctx
 * @param {string} name
 */
function recFile(ctx, name) {
  return path.join(ctx.stateDir, `merge-${name}.rec`);
}

/**
 * @param {Ctx} ctx
 * @param {string} name
 */
async function recClear(ctx, name) {
  await removeRetried(recFile(ctx, name));
}

/**
 * Writes the record's lines beside it and renames them over it.
 * @param {string} file
 * @param {string[]} recLines
 * @returns {Promise<boolean>} false when the record could not be written in full; the old record, if any, stays
 */
async function recSave(file, recLines) {
  const temp = `${file}.new`;
  try {
    writeFileSync(temp, recLines.map((line) => `${line}\n`).join(''));
    await renameRetried(temp, file);
    return true;
  } catch {
    try {
      rmSync(temp, { force: true });
    } catch {
      // A folder in its place stays; the Stop line names the record.
    }
    return false;
  }
}

/**
 * Step 6, '<key> <old main> <temp tip>' for each repo to merge. The line of a repo already raised stays as it is, so
 * the report keeps its first main and no other session's commits mix in.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} false when the record could not be written in full; the old record, if any, stays
 */
async function recWrite(ctx, run) {
  const file = recFile(ctx, run.name);
  const raised = await recRaised(ctx, run.name);
  const kept = lines(readText(file) ?? '').filter((line) => raised.includes(firstWord(line)));
  const added = run.merge.filter((key) => !raised.includes(key))
    .map((key) => `${key} ${run.intBase.get(key) ?? ''} ${run.intTip.get(key) ?? ''}`);
  return recSave(file, [...kept, ...added]);
}

/**
 * Drops the record lines of repos not raised, and the record with them when none is left. A record that could not be
 * rewritten stays as it was: the next round's record keeps only the raised lines of it.
 * @param {Ctx} ctx
 * @param {string} name
 */
async function recKeepRaised(ctx, name) {
  const file = recFile(ctx, name);
  const text = readText(file);
  if (text === null) return;
  const raised = await recRaised(ctx, name);
  const kept = lines(text).filter((line) => raised.includes(firstWord(line)));
  if (kept.length === 0) await recClear(ctx, name);
  else await recSave(file, kept);
}

/**
 * Step 5, right before main moves: the same side and merge repos as step 2, every side worktree still keeping its
 * conditions (in an umbrella its stub too, and the side folder still holding no docs), each tip still its review hash,
 * and no side commit outside the integration. A side that moved means the review mark is stale: review the change, fix
 * the mark, run again.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} false once stopped
 */
async function mergeRecheck(ctx, run) {
  const { name } = run;
  const side = [];
  const merge = [];
  for (const key of ctx.keys) {
    if (!(await hasBranch(ctx, repoDir(ctx, key), name))) continue;
    side.push(key);
    if ((await ahead(ctx, key, name)) !== '0') merge.push(key);
  }
  const words = (/** @type {string[]} */ keys) => keys.join(' ') || 'none';
  if (words(side) !== words(run.side) || words(merge) !== words(run.merge)) {
    run.stop('.', `side branch repos changed — at step 2 side ${words(run.side)} · to merge ${words(run.merge)}, now side ${words(side)} · to merge ${words(merge)}`);
  }
  sideFolderStops(ctx, run);
  for (const key of run.side) await worktreeStops(ctx, run, key);
  for (const key of run.merge) await recheckTip(ctx, run, key);
  return !run.stopped;
}

/**
 * Step 5 for one repo to merge: its tip is still the review hash and holds nothing the integration lacks.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 */
async function recheckTip(ctx, run, key) {
  const repo = repoDir(ctx, key);
  const tip = firstLine((await git(ctx, repo, ['rev-parse', '-q', '--verify', `refs/heads/${run.name}`], { stderr: 'pass' })).out);
  if (tip !== run.marks.get(key)) {
    run.stop(key, `review mark differs from the side branch tip — the side branch moved to ${tip.slice(0, 12)} after the integration. Review the changed range, fix the mark, then run again`);
  }
  const r = await git(ctx, repo, ['rev-list', '--count', `refs/heads/${run.name}`, `^${run.intTip.get(key) ?? ''}`], { stderr: 'drop' });
  const n = r.code === 0 ? firstLine(r.out) : '';
  if (n !== '0') run.stop(key, `${n || '?'} side branch commit(s) not in the integration`);
}

/**
 * Runs attempt, and again up to four times a second apart while it fails on an index.lock (another session's git).
 * @param {() => Promise<import('./git.mjs').GitResult>} attempt
 * @returns {Promise<import('./git.mjs').GitResult>} the last try's result
 */
async function retryLock(attempt) {
  for (let tries = 1; ; tries += 1) {
    const r = await attempt();
    if (r.code === 0 || !r.out.includes('index.lock') || tries === LOCK_TRIES) return r;
    await sleep(LOCK_WAIT_MS);
  }
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} q a path git tracks under that spelling
 * @returns {Promise<boolean>} true when git tracks q, in any case (a tracked file differing only in case is that same
 *   file on a case-blind disk)
 */
async function trackedAnyCase(ctx, repo, q) {
  return (await git(ctx, repo, ['ls-files', '-z', '--', `:(icase,literal)${q}`], { stderr: 'pass' })).out !== '';
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} q
 * @returns {Promise<boolean>} true when the folder q holds a file git does not track (ignored ones too)
 */
async function holdsUntracked(ctx, repo, q) {
  return (await git(ctx, repo, ['ls-files', '-o', '-z', '--', `:(literal)${q}`], { stderr: 'pass' })).out !== '';
}

/**
 * The part of the added path p the main checkout holds untracked: the path or a leading part of it as a file or link
 * git does not track, or the path as a folder with untracked or ignored files in it.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} p a path git gives, / between its parts
 * @returns {Promise<string|null>}
 */
async function blockedPart(ctx, repo, p) {
  const parts = p.split('/');
  for (let i = 1; i <= parts.length; i += 1) {
    const q = parts.slice(0, i).join('/');
    const st = lstatOf(path.join(repo, ...parts.slice(0, i)));
    if (st === null) return null;
    if (st.isSymbolicLink() || !st.isDirectory()) {
      if (!(await trackedAnyCase(ctx, repo, q))) return q;
    } else if (q === p && (await holdsUntracked(ctx, repo, q))) {
      return q;
    }
  }
  return null;
}

/**
 * The paths tip adds to main (a renamed path counts as added) that the main checkout holds untracked. The dry run lets
 * an ignored file be overwritten; this does not.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} tip
 * @returns {Promise<string[]>}
 */
async function addedBlocked(ctx, repo, tip) {
  const r = await git(ctx, repo, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', 'refs/heads/main', tip], { stderr: 'pass' });
  const blocked = [];
  for (const p of zSplit(r.out)) {
    const part = await blockedPart(ctx, repo, p);
    if (part !== null) blocked.push(part);
  }
  return blocked;
}

/**
 * The fast-forward's verdict without doing it. The index's file stats are refreshed first, as git merge does: a file
 * whose stat changed but whose content did not would read as a local change.
 * @param {Ctx} ctx
 * @param {string} repo
 * @param {string} tip
 */
async function ffDryRun(ctx, repo, tip) {
  await git(ctx, repo, ['update-index', '-q', '--refresh'], { stderr: 'drop' });
  return git(ctx, repo, ['read-tree', '-n', '-m', '-u', 'refs/heads/main', tip], { stderr: 'merge' });
}

/**
 * Step 6, the repo's main checkout takes the fast-forward: HEAD on main, nothing in progress or unmerged, the dry run
 * (the same verdict as the real one; no file changes and the index only gets its file stats refreshed) passes, and no
 * added path is blocked. Every finding is reported: the dry run stops at its first error.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 */
async function mainCheckoutReady(ctx, run, key) {
  const repo = repoDir(ctx, key);
  const tip = run.intTip.get(key) ?? '';
  const head = await checkoutHead(ctx, repo);
  if (head !== 'refs/heads/main') {
    run.stop(key, `main checkout HEAD is ${head} — it must be refs/heads/main`);
    return;
  }
  for (const item of await inProgress(ctx, repo)) {
    run.stop(key, `operation ${item} in progress in the main checkout — finish or abort it, then run again`);
  }
  const unmerged = zSplit((await git(ctx, repo, ['ls-files', '-u', '-z'], { stderr: 'pass' })).out)
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
  if (unmerged.length > 0) run.stop(key, `unresolved entries in the main checkout — ${[...new Set(unmerged)].sort(byteCompare).join(' ')}`);
  const dry = await retryLock(() => ffDryRun(ctx, repo, tip));
  if (dry.code !== 0) {
    run.stop(key, `main checkout cannot take it — ${lines(dry.out).filter((line) => /^(error|fatal):/.test(line)).slice(0, 3).join(' ')}`);
  }
  for (const p of await addedBlocked(ctx, repo, tip)) {
    run.stop(key, `path to be added ${p} — the main checkout holds it as an untracked file · symlink · ignored file (inside it, for a folder). Move or delete it, then run again`);
  }
}

/**
 * Step 6, before any repo moves: the plan head again from the working tree (a committed copy would miss an edit not
 * committed), every main of the placement where step 3 found it (else back to step 3), and each main checkout to raise.
 * Any other stop ends the run without a record: a rerun would stop the same way.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<'ready'|'moved'|'stopped'>}
 */
async function mergeReady(ctx, run) {
  holdStops(run, 'added to the plan head during the run', 'added to the plan head during the run');
  if (planField(run.plan, 'review').join('\n') !== run.review) {
    run.stop('.', 'review mark changed — the Review: field of the plan head changed during the run. Run merge again');
  }
  if (run.stopped) return 'stopped';
  const moved = [];
  for (const key of batchKeys(ctx, run)) {
    if ((await mainOf(ctx, repoDir(ctx, key))) !== run.intBase.get(key)) moved.push(key);
  }
  if (moved.length > 0) {
    out(ctx.io, `main moved: ${moved.join(' ')} — again from step 3 (integration · ②)`);
    return 'moved';
  }
  for (const key of run.merge) await mainCheckoutReady(ctx, run, key);
  return run.stopped ? 'stopped' : 'ready';
}

/**
 * @param {Ctx} ctx
 * @param {string} repo
 * @returns {Promise<string>} the commit main is at
 */
async function mainOf(ctx, repo) {
  return firstLine((await git(ctx, repo, ['rev-parse', 'refs/heads/main'], { stderr: 'pass' })).out);
}

/**
 * The command that shows the repo's main checkout state, or, when no quoting keeps its folder as it is in every shell,
 * the sentence naming the folder.
 * @param {string} repo
 */
function statusHint(repo) {
  const dir = shellArg(show(repo));
  return dir === null ? `git status in the folder ${show(repo)}` : `git -C ${dir} status`;
}

/**
 * A fast-forward that failed. Before this run raised any repo it goes back to step 3 when that main moved, or stops
 * without a record; once a repo was raised it is a half merge (a raised repo is never undone).
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string} key
 * @param {string} output git merge's output
 * @param {boolean} retry nothing raised by this run yet and main no longer where step 3 found it
 * @returns {Promise<'moved'|'stopped'|'half'>}
 */
async function raiseFailed(ctx, run, key, output, retry) {
  if (retry) {
    await recKeepRaised(ctx, run.name);
    out(ctx.io, `main moved: ${key} — no repo raised yet, so again from step 3 (integration · ②)`);
    return 'moved';
  }
  const raised = await recRaised(ctx, run.name);
  if (raised.length > 0) {
    mergeHalf(ctx, run, raised);
    return 'half';
  }
  await recClear(ctx, run.name);
  run.stop(key, `could not raise main — ${lines(output).slice(0, 2).join(' ')}. main is unchanged. Check the main checkout with ${statusHint(repoDir(ctx, key))} (when a hook refuses the main update, the side branch files stay staged)`);
  return 'stopped';
}

/**
 * Step 6, the record, then each repo's main fast-forwarded to its temp tip. No main moves without the record: a half
 * merge must be found again.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<'raised'|'moved'|'stopped'|'half'>}
 */
async function mergeRaise(ctx, run) {
  if (!(await recWrite(ctx, run))) {
    run.stop('.', `could not write the record — ${show(recFile(ctx, run.name))}. main is unchanged. Check the disk space and the write permission of that folder, then run again`);
    return 'stopped';
  }
  let raisedHere = false;
  for (const key of run.merge) {
    const repo = repoDir(ctx, key);
    const tip = run.intTip.get(key) ?? '';
    const r = await retryLock(() => git(ctx, repo, ['merge', '-q', '--ff-only', '--no-overwrite-ignore', tip], { stderr: 'merge' }));
    const main = await mainOf(ctx, repo);
    if (r.code === 0 && main === tip) {
      raisedHere = true;
      continue;
    }
    return raiseFailed(ctx, run, key, r.out, !raisedHere && main !== run.intBase.get(key));
  }
  return 'raised';
}

/**
 * '<key>: main <before>..<after>' for each record line.
 * @param {Ctx} ctx
 * @param {string[]} rec
 */
function mergeMains(ctx, rec) {
  for (const line of rec) {
    const [key = '', old = '', tip = ''] = line.trim().split(/[ \t]+/);
    if (key !== '') out(ctx.io, `${key}: main ${old.slice(0, 12)}..${tip.slice(0, 12)}`);
  }
}

/**
 * The half merge: what was raised, how to look at each repo not raised, and that the plan stays open.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string[]} raised
 */
function mergeHalf(ctx, run, raised) {
  const up = [];
  const not = [];
  for (const line of lines(readText(recFile(ctx, run.name)) ?? '')) {
    const key = line.trim().split(/[ \t]+/)[0];
    if (key === '') continue;
    if (raised.includes(key)) up.push(line);
    else not.push(key);
  }
  out(ctx.io, `Half merged: ${raised.join(' · ')} raised, ${not.join(' · ')} not raised`);
  mergeMains(ctx, up);
  for (const key of not) {
    out(ctx.io, `  ${key}: check git status of the main checkout of the repo not raised — ${statusHint(repoDir(ctx, key))}. When a hook refuses the main update, the side branch files stay staged`);
  }
  out(ctx.io, 'Next: once fixed, running merge again merges only the repos left. Leave the plan open');
}

/**
 * Step 8: each side repo's merged commits or why it was skipped, the scope repos without the branch, and each raised
 * main before..after.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {string[]} rec the record's lines
 */
async function mergeReport(ctx, run, rec) {
  out(ctx.io, `Merged: ${run.name}${run.partial ? ' (--partial)' : ''}`);
  for (const key of run.side) {
    const n = run.counts.get(key);
    if (n === undefined) {
      out(ctx.io, `${key}: skipped (0 side branch commits)`);
      continue;
    }
    out(ctx.io, `${key}: ${n} commit(s)`);
    const log = await git(ctx, repoDir(ctx, key), ['log', '--format=  %h %s', run.marks.get(key) ?? '', `^${run.intBase.get(key) ?? ''}`], { stderr: 'pass' });
    for (const line of lines(log.out)) out(ctx.io, line);
  }
  for (const note of run.notes) out(ctx.io, note);
  mergeMains(ctx, rec);
}

/**
 * Step 8, main moved; every side repo is counted once more. A side commit off main, or a broken side worktree condition,
 * keeps the plan open.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} false when the plan must stay open
 */
async function mergeFinal(ctx, run) {
  let left = 0;
  for (const key of run.side) left += Number(await ahead(ctx, key, run.name)) || 0;
  if (left > 0) {
    out(ctx.io, `${left} commit(s) left, plan not closed. Review the changed range, fix the review mark, then merge again`);
    return false;
  }
  let ok = true;
  for (const key of run.side) {
    for (const fault of await wtFaults(ctx, spot(ctx, key, run.name), run.name)) {
      out(ctx.io, `${key}: worktree ${wtFaultText(fault, run.name)}, plan not closed. Clean up or commit in the worktree, then run again`);
      ok = false;
    }
  }
  return ok;
}

/**
 * The next step after a merge, or after one found already done.
 * @param {Ctx} ctx
 * @param {Run} run
 */
function mergeNext(ctx, run) {
  out(ctx.io, run.partial ? 'Next: keep going on the side branch, the plan stays open' : 'Next: close the plan, then node scripts/trunk.mjs tidy');
}

/**
 * The end of every report: push stays with the user, the short map, the page rewritten and reloaded if Weft shows it.
 * @param {Ctx} ctx
 */
async function mergeTail(ctx) {
  out(ctx.io, 'push stays with the user');
  await mapRefreshIfOpen(ctx, await cmdShort(ctx));
}

/**
 * Step 7, once: the temp branch and places, when this run may have left any. A folder that cannot go is named; the
 * run's own result stands.
 * @param {Ctx} ctx
 * @param {Run} run
 */
async function mergeCleanup(ctx, run) {
  if (!run.tmp) return;
  const cleared = await tmpClear(ctx, run.name);
  run.tmp = false;
  if (!cleared.ok) out(ctx.io, cleared.line);
}

/**
 * True when the two integrations differ only in the docs main alone edits.
 * @param {Ctx} ctx
 * @param {string} before
 * @param {string} after
 */
async function onlyDocsDiffer(ctx, before, after) {
  const r = await git(ctx, ctx.root, ['diff', '--quiet', before, after, '--', '.', ':(exclude)docs', ':(exclude)CLAUDE.md', ':(exclude)CONTEXT.md'], { stderr: 'pass' });
  return r.code === 0;
}

/**
 * Step 4 of a round: every gate, or, in a single repo whose new integration differs from the verified one only in the
 * docs main alone edits, the docs gate with the verify result reused: frequent docs commits must not keep the merge
 * going forever.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {{tip: string, rows: GateRow[]}|null} verified
 * @returns {Promise<GateRow[]>}
 */
async function roundGates(ctx, run, verified) {
  if (verified === null || !(await onlyDocsDiffer(ctx, verified.tip, run.intTip.get('.') ?? ''))) return gateBatch(ctx, run);
  out(ctx.io, 'verify reused — only docs changed on main, so the integrated tree outside the docs is the one verified at ②');
  return [...verified.rows, await docsGate(ctx, run)];
}

/**
 * What a later round may reuse: in a single repo, the integration just verified and its repo rows.
 * @param {Ctx} ctx
 * @param {Run} run
 * @param {GateRow[]} rows
 * @returns {{tip: string, rows: GateRow[]}|null}
 */
function verifiedOf(ctx, run, rows) {
  if (ctx.mode !== 'single') return null;
  return { tip: run.intTip.get('.') ?? '', rows: rows.filter((row) => row.key !== DOCS_KEY) };
}

/**
 * Steps 7 and 3 of a round: the temp places a run left cleared, then the placement and integration. A folder that
 * cannot go stops the merge with its path.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<boolean>} false once stopped
 */
async function roundStart(ctx, run) {
  const cleared = await tmpClear(ctx, run.name);
  if (!cleared.ok) {
    out(ctx.io, cleared.line);
    run.stopped = true;
    // Said once: the cleanup at exit would only fail on it again. The next merge's first round tries it again.
    run.tmp = false;
    return false;
  }
  run.tmp = true;
  return integrate(ctx, run);
}

/**
 * Steps 3 to 6, from step 3 again while a main moved before this run raised any.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<number>} 0 merged, 1 stopped, 3 half merged
 */
async function mergeRounds(ctx, run) {
  /** @type {{tip: string, rows: GateRow[]}|null} */
  let verified = null;
  for (;;) {
    if (!(await roundStart(ctx, run))) return 1;
    const rows = await roundGates(ctx, run, verified);
    if (!(await gateVerdict(ctx, run, rows))) return 1;
    verified = verifiedOf(ctx, run, rows);
    if (!(await mergeRecheck(ctx, run))) return 1;
    const ready = await mergeReady(ctx, run);
    if (ready === 'moved') continue;
    if (ready === 'stopped') return 1;
    const raised = await mergeRaise(ctx, run);
    if (raised !== 'moved') return RAISE_CODES[raised];
  }
}

/**
 * After every repo was raised: the record goes, then the temp places, the report and the final count.
 * @param {Ctx} ctx
 * @param {Run} run
 * @returns {Promise<number>}
 */
async function mergeDone(ctx, run) {
  const rec = lines(readText(recFile(ctx, run.name)) ?? '');
  await recClear(ctx, run.name);
  await mergeCleanup(ctx, run);
  await mergeReport(ctx, run, rec);
  const closed = await mergeFinal(ctx, run);
  if (closed) mergeNext(ctx, run);
  await mergeTail(ctx);
  return closed ? 0 : 1;
}

/**
 * Merges the side into main after two checks: nothing left out (step 2) and nothing broken (steps 3 and 4).
 * @param {Ctx} ctx
 * @param {string} name
 * @param {boolean} partial
 * @returns {Promise<number>}
 */
export async function cmdMerge(ctx, name, partial) {
  out(ctx.io, `trunk.mjs merge · ${show(ctx.root)}`);
  refusePlace(ctx);
  refuseHeavy(ctx);
  await openNameOk(ctx, name);
  takeLockOrRefuse(ctx, `merge ${name}`);
  const run = newRun(ctx, name, partial);
  mergeLog(ctx, run);
  if (mergePlan(ctx, run)) await mergeSides(ctx, run);
  if (run.stopped) return 1;
  if (run.merge.length === 0) {
    if (!(await mergeNothing(ctx, run))) return 1;
    mergeNext(ctx, run);
    await mergeTail(ctx);
    return 0;
  }
  onExit(ctx.io, () => mergeCleanup(ctx, run));
  const code = await mergeRounds(ctx, run);
  if (code === 3) {
    await mergeCleanup(ctx, run);
    await mergeTail(ctx);
    return 3;
  }
  return code === 0 ? mergeDone(ctx, run) : 1;
}

/**
 * @param {import('./io.mjs').Io} io
 * @returns {number}
 */
function usage(io) {
  err(io, HELP);
  return 2;
}

/**
 * The argument lists each command takes ('' is the short map, run with no argument; help takes any).
 * @type {Record<string, (argv: string[]) => boolean>}
 */
const SHAPES = {
  '': (argv) => argv.length === 0,
  status: (argv) => argv.length === 1,
  map: (argv) => argv.length === 1,
  help: () => true,
  tidy: (argv) => argv.length === 1,
  open: (argv) => argv.length === 2,
  merge: (argv) => argv.length === 2 || (argv.length === 3 && argv[2] === '--partial'),
  ledger: (argv) => argv.length === 1 || (argv.length === 3 && argv[1] === 'next' && /^[A-Z]+$/.test(argv[2])),
};

/**
 * The commands that run on the root and end with their exit code.
 * @type {Record<string, (ctx: Ctx, argv: string[]) => number|Promise<number>>}
 */
const COMMANDS = {
  status: (ctx) => cmdStatus(ctx),
  map: (ctx) => cmdMap(ctx),
  tidy: (ctx) => cmdTidy(ctx),
  open: (ctx, argv) => cmdOpen(ctx, argv[1]),
  merge: (ctx, argv) => cmdMerge(ctx, argv[1], argv[2] === '--partial'),
  ledger: (ctx, argv) => (argv.length === 1 ? cmdLedger(ctx) : cmdLedgerNext(ctx, argv[2])),
};

/**
 * Runs the command argv names, or prints the usage on stderr (exit 2) when argv is no command.
 * @param {Ctx} ctx
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
async function dispatch(ctx, argv) {
  const command = argv[0] ?? '';
  if (!Object.hasOwn(SHAPES, command) || !SHAPES[command](argv)) return usage(ctx.io);
  if (command === 'help') {
    out(ctx.io, HELP);
    return 0;
  }
  if (command === '') {
    await cmdShort(ctx);
    return 0;
  }
  return COMMANDS[command](ctx, argv);
}

/**
 * The folder trunk.mjs was started from, when it reaches this folder's modules through a link; null otherwise. node
 * follows links to find a module, so through a link the root would be the git of the link's target.
 * @param {string} scriptDir
 * @returns {string|null}
 */
function linkedEntry(scriptDir) {
  const entry = process.argv[1];
  if (typeof entry !== 'string') return null;
  const dir = path.dirname(entry);
  return samePath(dir, scriptDir) ? null : dir;
}

/**
 * From git to the command's code. The root comes from the git that holds this file's scripts/ folder, so the copy in a
 * side worktree finds the main checkout too.
 * @param {import('./io.mjs').Io} io
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
async function runTrunk(io, argv) {
  const scriptDir = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
  const file = gitFile(process.env, scriptDir);
  const entry = linkedEntry(scriptDir);
  if (entry !== null) {
    err(io, `trunk.mjs: ${show(entry)} reaches trunk through a link to ${show(scriptDir)} — copy trunk.mjs and lib/ instead`);
    return 2;
  }
  // Windows node in a WSL folder, the shell's or the one trunk.mjs sits in, would write records WSL's git cannot read.
  if (process.platform === 'win32' && (isWslUnc(process.cwd()) || isWslUnc(scriptDir))) {
    out(io, 'Refused: this is a WSL folder — install node inside WSL and run trunk there');
    return 2;
  }
  watchSignals(io);
  const gitInfo = { file, env: await gitEnvOf(file, process.env, scriptDir) };
  return dispatch(await trunkInit(scriptDir, gitInfo, io), argv);
}

/**
 * The code of a run that threw: a TrunkExit's own, a signal's, 2 with the stack for anything unexpected. A
 * SetupError goes on to the entry, which prints its message.
 * @param {import('./io.mjs').Io} io
 * @param {unknown} e
 * @returns {number}
 */
function codeOf(io, e) {
  if (e instanceof TrunkExit) return e.code;
  if (e instanceof Interrupted) return exitCodeFor(e.signal);
  if (e instanceof SetupError) throw e;
  err(io, e instanceof Error && e.stack !== undefined ? e.stack : String(e));
  return 2;
}

/**
 * The cleanup at the end. A step that throws is named on stderr (the log may be what failed) and the run's own code
 * stands; a run that had ended 0 ends 2.
 * @param {import('./io.mjs').Io} io
 * @param {number} code
 * @returns {Promise<number>}
 */
async function cleanUp(io, code) {
  try {
    await runExit(io);
    return code;
  } catch (e) {
    let line = String(e);
    if (e instanceof SetupError) line = `trunk: ${e.message}`;
    else if (e instanceof Error && e.stack !== undefined) line = e.stack;
    process.stderr.write(`${line}\n`);
    return code === 0 ? 2 : code;
  }
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>} the exit code: a noted signal's once one came
 */
export async function main(argv) {
  const io = makeIo();
  let code = 2;
  try {
    code = await runTrunk(io, argv);
  } catch (e) {
    code = codeOf(io, e);
  } finally {
    code = await cleanUp(io, code);
  }
  const signal = pending(io);
  return signal === null ? code : exitCodeFor(signal);
}
