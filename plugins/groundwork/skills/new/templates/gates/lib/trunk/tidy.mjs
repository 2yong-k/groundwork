// @ts-check
// trunk.mjs tidy: removes the side branches whose plan is closed, whose commits are all on main and whose worktrees
// hold nothing that removal would lose. Anything else stays and is reported with its reason. Importing it runs
// nothing.
import { existsSync, readFileSync, rmdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { byteCompare, lines } from '../text.mjs';
import { git, zSplit } from './git.mjs';
import { out } from './io.mjs';
import { canon, isUnder, samePath, show } from './paths.mjs';
import {
  ahead, firstLine, hasBranch, isAncestor, namesIn, planClosed, planFor, planSides, reflogOrphans, refuseHeavy,
  refusePlace, repoDir, sideFolderFaults, sideState, spot, stubState, takeLockOrRefuse, tmpRemove, wtFaults, wtId,
  wtList,
} from './core.mjs';

/** @typedef {import('./core.mjs').Ctx} Ctx */
/** @typedef {import('./core.mjs').GitCache} GitCache */

/**
 * @param {string} file
 * @returns {Buffer|null}
 */
function bytesOf(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

/**
 * True when both files can be read and hold the same bytes.
 * @param {string} a
 * @param {string} b
 */
function sameBytes(a, b) {
  const x = bytesOf(a);
  const y = bytesOf(b);
  return x !== null && y !== null && x.equals(y);
}

/**
 * What would go unseen with the worktree: refs of its own, hidden changes (skip-worktree, assume-unchanged), which show
 * in no status, and protected ignored files. Secrets cannot be committed, so an ignored .env* or *.local.json lost here
 * is lost for good; rebuildable ignored files such as node_modules/ are not looked at.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} repo
 * @param {string} wt
 * @param {GitCache} [cache]
 */
async function unseenBlockers(ctx, key, repo, wt, cache) {
  const found = [];
  const refs = await git(ctx, wt, ['for-each-ref', '--format=%(refname)', 'refs/worktree/'], { stderr: 'pass', cache });
  for (const ref of lines(refs.out)) found.push(`${key}: ${ref} exists`);
  const tags = await git(ctx, wt, ['ls-files', '-v', '-z'], { stderr: 'pass', cache });
  for (const item of zSplit(tags.out)) {
    const cut = item.indexOf(' ');
    const tag = cut === -1 ? item : item.slice(0, cut);
    if (cut !== -1 && (tag === 'S' || /^[a-z]$/.test(tag))) found.push(`${key}: hidden change ${item.slice(cut + 1)}`);
  }
  const ignored = await git(ctx, wt, ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--',
    ':(glob)**/.env*', ':(glob)**/*.local.json', ':(exclude,glob)**/node_modules/**'], { stderr: 'pass', cache });
  for (const rel of zSplit(ignored.out)) {
    const parts = rel.split('/');
    if (!sameBytes(path.join(wt, ...parts), path.join(repo, ...parts))) {
      found.push(`${key}: protected ignored file ${rel} differs from the main checkout`);
    }
  }
  return found;
}

/**
 * The branch conditions: the main checkout on main (git branch -d judges against HEAD) and every side commit on main.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} repo
 * @param {string} name
 * @param {GitCache} [cache]
 */
async function branchBlockers(ctx, key, repo, name, cache) {
  const found = [];
  const head = await git(ctx, repo, ['symbolic-ref', '-q', 'HEAD'], { stderr: 'pass', cache });
  if (firstLine(head.out) !== 'refs/heads/main') found.push(`${key}: main checkout HEAD is not main`);
  const n = await ahead(ctx, key, name, cache);
  if (n !== '0' || !(await isAncestor(ctx, repo, `refs/heads/${name}`, 'refs/heads/main', cache))) {
    found.push(`${key}: ${n || '?'} side branch commit(s) not on main`);
  }
  return found;
}

/**
 * The worktree's own conditions, and the commits its HEAD reflog alone holds.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} repo
 * @param {string} wt
 * @param {string} name
 * @param {GitCache} [cache]
 */
async function worktreeBlockers(ctx, key, repo, wt, name, cache) {
  const found = (await wtFaults(ctx, wt, name, cache)).map((fault) => `${key}: worktree ${fault}`);
  const id = await wtId(ctx, repo, wt, cache);
  if (id === null) return [...found, `${key}: could not find the worktree record`];
  const orphans = await reflogOrphans(ctx, repo, id, cache);
  return [...found, ...orphans.map((hash) => `${key}: commit made on a detached HEAD and left behind ${hash.slice(0, 12)}`)];
}

/**
 * The conditions of one repo's side that keep it.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
async function repoBlockers(ctx, key, name, cache) {
  const repo = repoDir(ctx, key);
  const state = await sideState(ctx, key, name, cache);
  if (state === 'locked') return [`${key}: worktree locked`];
  if (state !== 'side') return [`${key}: not a side branch (${state})`];
  const wt = spot(ctx, key, name);
  const found = [
    ...(await branchBlockers(ctx, key, repo, name, cache)),
    ...(await worktreeBlockers(ctx, key, repo, wt, name, cache)),
    ...(await unseenBlockers(ctx, key, repo, wt, cache)),
  ];
  // git ignores CLAUDE.md, so worktree remove would take an edited stub with it.
  if (ctx.mode === 'umbrella' && stubState(ctx, key, name) === 'foreign') found.push(`${key}: CLAUDE.md in the worktree is not the trunk stub`);
  // A resolvable upstream makes git branch -d judge against it instead of HEAD: the worktree would go and the branch
  // stay.
  const upstream = firstLine((await git(ctx, repo, ['rev-parse', '-q', '--verify', `${name}@{upstream}`], { stderr: 'pass', cache })).out);
  if (upstream !== '' && !(await isAncestor(ctx, repo, `refs/heads/${name}`, upstream, cache))) {
    found.push(`${key}: upstream does not hold the side branch tip`);
  }
  return found;
}

/**
 * '<key>: <reason>' for each condition that keeps the side; none means it may go. The plan comes first: a side just
 * opened has no commits, so it looks merged and clean. A read-only scan passes its cache; tidy passes none, as it
 * checks again right before removing.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function tidyBlockers(ctx, name, cache) {
  const plans = planFor(ctx, name);
  if (plans.length === 0) return ['.: no plan'];
  if (plans.length > 1) return ['.: two or more plans'];
  if (!planClosed(plans[0])) return ['.: plan open'];
  const found = [];
  for (const key of ctx.keys) {
    if (await hasBranch(ctx, repoDir(ctx, key), name, cache)) found.push(...(await repoBlockers(ctx, key, name, cache)));
  }
  // What a session wrote to ../docs/ from a worktree lands in the side folder: named, so it is moved to the umbrella
  // docs before the side goes.
  const strays = ctx.mode === 'umbrella' ? sideFolderFaults(ctx, name) : [];
  for (const fault of strays) found.push(`.: stray copy in the side folder ${show(fault.path)}`);
  return [...found, ...(await tidyNested(ctx, name, cache))];
}

/**
 * Removing a worktree removes the worktrees nested in its folder too, with their uncommitted files.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {GitCache} [cache]
 * @returns {Promise<string[]>}
 */
export async function tidyNested(ctx, name, cache) {
  const side = path.join(ctx.root, '.worktrees', name);
  const keys = ctx.mode === 'single' ? ctx.keys : [...ctx.keys, '.'];
  const found = [];
  for (const key of keys) {
    const own = ctx.mode === 'umbrella' && key === '.' ? null : spot(ctx, key, name);
    for (const wt of await wtList(ctx, repoDir(ctx, key), cache)) {
      if (!existsSync(wt.path) || !isUnder(wt.path, side) || (own !== null && samePath(wt.path, own))) continue;
      found.push(`${key}: another worktree inside the side branch folder ${show(canon(wt.path))}`);
    }
  }
  return found;
}

/**
 * Prints the kept line; the key of a single repo (or of the plan) says nothing.
 * @param {Ctx} ctx
 * @param {string} name
 * @param {string} reason
 */
export function tidyKept(ctx, name, reason) {
  out(ctx.io, `Kept: ${name} — ${reason.startsWith('.: ') ? reason.slice(3) : reason}`);
}

/**
 * Removes one repo's side worktree, never by force, then its branch with git branch -d.
 * @param {Ctx} ctx
 * @param {string} key
 * @param {string} name
 * @returns {Promise<string|null>} why it stays, or null once both went
 */
async function removeSide(ctx, key, name) {
  const repo = repoDir(ctx, key);
  const wt = await git(ctx, repo, ['worktree', 'remove', spot(ctx, key, name)], { stderr: 'merge' });
  if (wt.code !== 0) return `${key}: worktree remove failed — ${firstLine(wt.out)}`;
  const branch = await git(ctx, repo, ['branch', '-d', name], { stderr: 'merge' });
  return branch.code === 0 ? null : `${key}: branch -d failed — ${firstLine(branch.out)}`;
}

/**
 * Removes the side in each repo that has it, printing why a repo's side stays as it goes.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {Promise<{kept: boolean, removed: string[]}>} kept: some repo's side stays; removed: the keys whose went
 */
async function removeEach(ctx, name) {
  let kept = false;
  const removed = [];
  for (const key of ctx.keys) {
    if (!(await hasBranch(ctx, repoDir(ctx, key), name))) continue;
    const reason = await removeSide(ctx, key, name);
    if (reason === null) removed.push(key);
    else tidyKept(ctx, name, reason);
    kept = kept || reason !== null;
  }
  return { kept, removed };
}

/**
 * Removes the side in each repo that has it. A worktree that will not go (locked, or holding a submodule) keeps its
 * branch. In an umbrella the side folder goes last, and only when empty.
 * @param {Ctx} ctx
 * @param {string} name
 */
export async function tidyRemove(ctx, name) {
  const { kept, removed } = await removeEach(ctx, name);
  if (kept && removed.length > 0) tidyKept(ctx, name, `.: removed in the other repos: ${removed.join(' ')}`);
  if (!kept && (ctx.mode === 'single' || removeSideFolder(ctx, name))) out(ctx.io, `Removed: ${name}`);
}

/**
 * Removes the umbrella side folder once every repo worktree in it went; a folder still holding anything stays.
 * @param {Ctx} ctx
 * @param {string} name
 * @returns {boolean} false when it stays
 */
function removeSideFolder(ctx, name) {
  const side = path.join(ctx.root, '.worktrees', name);
  try {
    if (!statSync(side).isDirectory()) return true;
  } catch {
    return true;
  }
  try {
    rmdirSync(side);
    return true;
  } catch {
    tidyKept(ctx, name, `.: side branch folder not empty ${show(side)}`);
    return false;
  }
}

/**
 * The names in tmpRoot, dot names skipped, in byte order; none when it is not there.
 * @param {Ctx} ctx
 */
function tempEntries(ctx) {
  return namesIn(ctx.tmpRoot).map((n) => path.join(ctx.tmpRoot, n));
}

/**
 * Temp worktrees and branches of merges that died. Only called under the lock, so no merge is running.
 * @param {Ctx} ctx
 * @returns {Promise<boolean>} false when a temp place stayed (its line was printed)
 */
export async function tidySweep(ctx) {
  let swept = true;
  for (const repo of ctx.repos) {
    for (const wt of await wtList(ctx, repo)) {
      if (!isUnder(wt.path, ctx.tmpRoot) || samePath(wt.path, ctx.tmpRoot)) continue;
      const r = await tmpRemove(ctx, wt.path);
      out(ctx.io, r.ok ? `Removed temp: ${show(wt.path)}` : r.line);
      if (!r.ok) swept = false;
    }
  }
  for (const p of tempEntries(ctx)) {
    const r = await tmpRemove(ctx, p);
    if (r.ok) continue;
    out(ctx.io, r.line);
    swept = false;
  }
  try {
    rmdirSync(ctx.tmpRoot);
  } catch {
    // Not there, or still holding something a refusal above named.
  }
  await sweepTempBranches(ctx);
  return swept;
}

/**
 * The temp branches (trunk-tmp/<name>) of each repo. They go with update-ref -d: a failed integration commit is on no
 * main, so the branch delete that refuses unmerged work would refuse it.
 * @param {Ctx} ctx
 */
async function sweepTempBranches(ctx) {
  for (const key of ctx.keys) {
    const repo = repoDir(ctx, key);
    const refs = await git(ctx, repo, ['for-each-ref', '--format=%(refname)', 'refs/heads/trunk-tmp/'], { stderr: 'pass' });
    for (const ref of lines(refs.out)) {
      const r = await git(ctx, repo, ['update-ref', '-d', ref], { stderr: 'pass' });
      if (r.code === 0) out(ctx.io, `Removed temp branch: ${key} ${ref.slice('refs/heads/'.length)}`);
    }
  }
}

/**
 * Each side named in a plan head that has a branch in some repo is removed, or kept with its reasons. A temp place
 * that stayed is a stop: the sides are still tidied, and the exit is 1.
 * @param {Ctx} ctx
 * @returns {Promise<number>}
 */
export async function cmdTidy(ctx) {
  out(ctx.io, `trunk.mjs tidy · ${show(ctx.root)}`);
  refusePlace(ctx);
  refuseHeavy(ctx);
  takeLockOrRefuse(ctx, 'tidy');
  const swept = await tidySweep(ctx);
  const names = [...new Set(planSides(ctx).map((side) => side.name))].filter((name) => name !== '').sort(byteCompare);
  let any = false;
  for (const name of names) {
    if (!(await anyBranch(ctx, name))) continue;
    any = true;
    // Checked again right before removing: the lock does not stop a session working in that side.
    let reasons = await tidyBlockers(ctx, name);
    if (reasons.length === 0) reasons = await tidyBlockers(ctx, name);
    if (reasons.length > 0) for (const reason of reasons) tidyKept(ctx, name, reason);
    else await tidyRemove(ctx, name);
  }
  if (!any) out(ctx.io, 'No side branch to tidy');
  return swept ? 0 : 1;
}

/**
 * @param {Ctx} ctx
 * @param {string} name
 */
async function anyBranch(ctx, name) {
  for (const repo of ctx.repos) if (await hasBranch(ctx, repo, name)) return true;
  return false;
}
