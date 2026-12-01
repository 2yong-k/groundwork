// @ts-check
// The one lock of open, merge and tidy: <state dir>/lock, a dir holding pid, what and since. The pid file holds the
// holder's pid and, on its second line, the host tag of the system it runs on (platform, host name, WSL distro): a pid
// can only be checked on its own system, and a repo on a Windows drive is shared by Windows and WSL. A pid file with
// no second line counts as this host's. A lock of another host is never judged stale and never removed: the run is
// refused instead. Importing it runs nothing.
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isZombie } from '../proc.mjs';
import { lines } from '../text.mjs';
import { show } from './paths.mjs';

// A dir with no pid is a claim that crashed between its mkdir and its pid write once it is this old.
const STALE_MS = 10000;
const TRIES = 3;

/**
 * The lock's fs and process calls; tests replace some of them. A call that fails reports it in its value (rm and
 * write ignore a failure); an error that is no fs error propagates.
 * @typedef {{pid: number, tag: string, mkdir(p: string): boolean, createExcl(p: string, text: string): boolean,
 *   read(p: string): string|null, write(p: string, text: string): void, rm(p: string): void,
 *   rmdir(p: string): boolean, isDir(p: string): boolean, exists(p: string): boolean,
 *   mtimeMs(p: string): number|null, now(): number, alive(pid: number): boolean}} LockOps
 */

/** @typedef {{text: string|null, pid: string, tag: string|undefined}} Owner */

/**
 * fn's value, or fallback when it throws an fs error (one naming its syscall). Node's argument errors (ERR_*) carry a
 * code too, but no syscall: a bad call is a bug and propagates.
 * @template T
 * @param {() => T} fn
 * @param {T} fallback
 * @returns {T}
 */
function quietly(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    if (typeof (/** @type {{syscall?: unknown}} */ (err))?.syscall !== 'string') throw err;
    return fallback;
  }
}

/** @returns {string} `<platform>:<host name>:<WSL distro or ''>` */
export function hostTag() {
  return `${process.platform}:${os.hostname()}:${process.env.WSL_DISTRO_NAME || ''}`;
}

/**
 * kill(pid, 0) returns for a live process and fails with EPERM for a live one of another user or the system. A pid
 * that is no positive integer is dead: kill(0) would signal the caller's own process group. A zombie is dead too:
 * kill(pid, 0) still returns for one.
 * @param {number} pid
 * @returns {boolean}
 */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return !isZombie(pid);
  } catch (err) {
    return (/** @type {{code?: unknown}} */ (err))?.code === 'EPERM';
  }
}

/** @returns {LockOps} */
export function realOps() {
  return {
    pid: process.pid,
    tag: hostTag(),
    mkdir: (p) => quietly(() => {
      mkdirSync(p);
      return true;
    }, false),
    // O_EXCL (CREATE_NEW on Windows): of two claimers only one creates the file. A failed write leaves it empty.
    createExcl: (p, text) => quietly(() => {
      const fd = openSync(p, 'wx');
      try {
        writeSync(fd, text);
      } finally {
        closeSync(fd);
      }
      return true;
    }, false),
    read: (p) => quietly(() => readFileSync(p, 'utf8'), null),
    write: (p, text) => quietly(() => writeFileSync(p, text), undefined),
    rm: (p) => quietly(() => unlinkSync(p), undefined),
    rmdir: (p) => quietly(() => {
      rmdirSync(p);
      return true;
    }, false),
    isDir: (p) => quietly(() => statSync(p).isDirectory(), false),
    exists: (p) => existsSync(p),
    mtimeMs: (p) => quietly(() => statSync(p).mtimeMs, null),
    now: () => Date.now(),
    alive: pidAlive,
  };
}

/**
 * The dir's pid file: its text (null when it cannot be read), its first line and its second (undefined when absent).
 * @param {string} dir
 * @param {LockOps} ops
 * @returns {Owner}
 */
function ownerOf(dir, ops) {
  const text = ops.read(path.join(dir, 'pid'));
  const [pid = '', tag] = text === null ? [] : lines(text);
  return { text, pid, tag };
}

/** @param {Owner} owner @param {LockOps} ops */
const isForeign = (owner, ops) => owner.tag !== undefined && owner.tag !== ops.tag;
/** @param {Owner} owner @param {LockOps} ops */
const isMine = (owner, ops) => owner.pid === String(ops.pid) && owner.tag === ops.tag;
/** @param {Owner} owner @param {LockOps} ops */
function isDead(owner, ops) {
  // A pid line that is not all digits names no process: NaN, which is never alive.
  const pid = /^[0-9]+$/.test(owner.pid) ? Number(owner.pid) : Number.NaN;
  return !isForeign(owner, ops) && !ops.alive(pid);
}

/**
 * True when p was last modified over STALE_MS ago.
 * @param {string} p
 * @param {LockOps} ops
 */
function isOld(p, ops) {
  const m = ops.mtimeMs(p);
  return m !== null && ops.now() - m > STALE_MS;
}

/**
 * The local time as YYYY-MM-DD HH:MM:SS.
 * @param {Date} d
 */
function localStamp(d) {
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} `
    + `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/**
 * Takes the dir by creating its pid file with O_EXCL, so one process wins even where a mkdir reports success to two
 * racing callers. The read-back fails a claimer that stalled between creating and writing the file until it was
 * cleared.
 * @param {string} dir
 * @param {LockOps} ops
 * @returns {boolean}
 */
export function lockClaim(dir, ops) {
  return ops.mkdir(dir)
    && ops.createExcl(path.join(dir, 'pid'), `${ops.pid}\n${ops.tag}\n`)
    && isMine(ownerOf(dir, ops), ops);
}

/**
 * A lock is stale when its pid is dead on this host, or when it has had no pid for over STALE_MS (a crash between
 * mkdir and the pid write; an empty pid file counts as no pid). Another host's lock is never stale.
 * @param {string} dir
 * @param {LockOps} ops
 * @returns {boolean}
 */
export function lockStale(dir, ops) {
  const owner = ownerOf(dir, ops);
  if (owner.pid === '') return isOld(dir, ops);
  return isDead(owner, ops);
}

/**
 * Removes a dir judged stale, but not a claim made since: rmdir leaves a claimed dir alone, and the pid file goes only
 * while it names a dead pid of this host, or is empty and over STALE_MS old (its holder died between creating and
 * writing it). Either kind keeps every claimer out until it is gone, so it goes last. A pid-less lock's what and since
 * go only while no pid has appeared: a claimer's pid comes before its own.
 * @param {string} dir
 * @param {LockOps} ops
 */
export function lockClear(dir, ops) {
  const pidFile = path.join(dir, 'pid');
  const owner = ownerOf(dir, ops);
  const unwritten = owner.pid === '' && owner.text !== null && isOld(pidFile, ops);
  if ((owner.pid !== '' && isDead(owner, ops)) || unwritten) {
    for (const name of ['what', 'since', 'pid']) ops.rm(path.join(dir, name));
  } else if (!ops.exists(pidFile)) {
    for (const name of ['what', 'since']) ops.rm(path.join(dir, name));
  }
  ops.rmdir(dir);
}

/**
 * One breaker at a time, so a late one cannot remove a lock someone else just took. A breaker that crashed leaves its
 * dir, cleared by the rules of a lock: a live breaker's dir is kept however old, as a breaker that stalled still acts
 * once it resumes.
 * @param {string} lock
 * @param {LockOps} ops
 */
export function lockBreak(lock, ops) {
  const breaker = `${lock}.break`;
  if (!lockClaim(breaker, ops)) {
    if (lockStale(breaker, ops)) lockClear(breaker, ops);
    return;
  }
  if (lockStale(lock, ops)) lockClear(lock, ops);
  lockUnclaim(breaker, ops);
}

/**
 * Removes the dir only while its pid file is this process's, on this host.
 * @param {string} dir
 * @param {LockOps} ops
 */
export function lockUnclaim(dir, ops) {
  if (!isMine(ownerOf(dir, ops), ops)) return;
  ops.rm(path.join(dir, 'pid'));
  ops.rmdir(dir);
}

/**
 * The refusal line for a lock another system holds. Its pid cannot be checked here, and that system may be gone for
 * good (a host name that changed with the network, a container made again): only a person can tell, so the line
 * names the lock to remove.
 * @param {Owner} owner
 * @param {string} since
 * @param {string} lock
 */
function foreignLine(owner, since, lock) {
  return `Refused: locked from another system (${owner.tag}, pid ${owner.pid}, since ${since || '?'}) — its pid cannot be `
    + `checked from here. Run again once it ends, or from that system; the lock is ${show(lock)}, remove it if that `
    + 'system is gone';
}

/**
 * The refusal line for a lock that could not be taken. A stale lock waits on its breaker, named so that a pid reused
 * by a process that is no breaker can be found; a holder's since lets a human see a pid that a long-lived process
 * reused. A pid or what file is empty for the moment between its claim and its write.
 * @param {string} lock
 * @param {LockOps} ops
 * @returns {string}
 */
function refusal(lock, ops) {
  if (!ops.isDir(lock)) {
    return `Refused: cannot create the lock ${show(lock)} (disk full, or its parent dir gone or read-only?)`;
  }
  const breaker = `${lock}.break`;
  if (ops.isDir(breaker) && lockStale(lock, ops)) {
    const pid = ownerOf(breaker, ops).pid || '?';
    return `Refused: pid ${pid} is breaking a stale lock (${show(lock)}.break) — run again once it ends`;
  }
  const owner = ownerOf(lock, ops);
  const since = firstLine(ops.read(path.join(lock, 'since')));
  if (owner.pid !== '' && isForeign(owner, ops)) return foreignLine(owner, since, lock);
  return holderLine(lock, owner, since, ops);
}

/**
 * The refusal line for a lock this system holds: what holds it, its pid and, once written, since when and the lock.
 * Windows soon gives a killed holder's pid to another process, which can keep the lock looking held for good: only a
 * person can tell, so a line with a pid names the lock to remove.
 * @param {string} lock
 * @param {Owner} owner
 * @param {string} since
 * @param {LockOps} ops
 */
function holderLine(lock, owner, since, ops) {
  const by = firstLine(ops.read(path.join(lock, 'what'))) || '?';
  const at = since === '' ? '' : ` since ${since}`;
  const way = owner.pid === '' ? '' : `; the lock is ${show(lock)}, remove it if pid ${owner.pid} is no trunk run`;
  return `Refused: locked by ${by} (pid ${owner.pid || '?'})${at} — run again once it ends${way}`;
}

/**
 * Makes dir and its parents.
 * @param {string} dir
 * @returns {string} '' once dir is there, else the code of the fs error that stopped it
 */
function makeStateDir(dir) {
  try {
    mkdirSync(dir, { recursive: true });
    return '';
  } catch (err) {
    const code = (/** @type {{code?: unknown}} */ (err))?.code;
    if (typeof code !== 'string') throw err;
    return code;
  }
}

/** @param {string|null} text */
function firstLine(text) {
  return text === null ? '' : lines(text)[0] || '';
}

/**
 * Takes the lock for what (a command line such as 'merge auth'). The caller registers lockRelease to run at its exit
 * first, so a run stopped while it breaks a lock frees the break dir too.
 * @param {string} stateDir
 * @param {string} what
 * @param {LockOps} ops
 * @returns {{ok: true} | {ok: false, line: string}}
 */
export function lockTake(stateDir, what, ops) {
  const lock = path.join(stateDir, 'lock');
  // No lock can be claimed under a state dir that cannot be made: refused before any claim, its fs code the cause.
  const code = makeStateDir(stateDir);
  if (code !== '') return { ok: false, line: `Refused: cannot create the state dir ${show(stateDir)} (${code})` };
  let tries = 0;
  while (!lockClaim(lock, ops)) {
    // Tried again: a lock gone since the claim failed (just released), and a stale one once broken.
    if (tries < TRIES && (!ops.isDir(lock) || lockStale(lock, ops))) {
      if (ops.isDir(lock)) lockBreak(lock, ops);
      tries += 1;
      continue;
    }
    return { ok: false, line: refusal(lock, ops) };
  }
  // The pid is the claim, so what and since come after it: a reader can briefly see the pid without them.
  ops.write(path.join(lock, 'what'), `${what}\n`);
  ops.write(path.join(lock, 'since'), `${localStamp(new Date(ops.now()))}\n`);
  return { ok: true };
}

/**
 * Removes only the lock and the break dir this process holds; the pid file of the lock last, as while it is there no
 * one else can claim the lock and write their own what and since.
 * @param {string} stateDir
 * @param {LockOps} ops
 */
export function lockRelease(stateDir, ops) {
  const lock = path.join(stateDir, 'lock');
  lockUnclaim(`${lock}.break`, ops);
  if (!isMine(ownerOf(lock, ops), ops)) return;
  for (const name of ['what', 'since', 'pid']) ops.rm(path.join(lock, name));
  ops.rmdir(lock);
}
