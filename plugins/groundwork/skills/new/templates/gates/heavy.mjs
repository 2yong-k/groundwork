// Usage: node scripts/heavy.mjs <need-GB> <command> [args...]
// Runs one heavy command (build, typecheck, test, e2e) at a time across all agents, and only once enough memory is
// available. Waiting here holds no heavy memory. A need above the machine's total memory could never be met, and a
// command that is not found could never run, so both exit 2 before taking the lock. Returns the command's exit code.
// The command is looked up with <cwd>/node_modules/.bin first, as a package manager's exec does.
// The lock is the bash version's, byte for byte, since a run of that version in another project or checkout on this
// machine shares the default lock: a dir that holds only a pid file, <pid> and a newline. The pid file, created with
// O_EXCL, is the claim, not the mkdir. A lock is taken over when its owner pid is gone (a pid file that holds no
// positive integer counts as gone), or when it has had no pid for over 10 s, which is what a crash between mkdir and
// the pid write leaves behind (an empty pid file counts as no pid). Only the holder of <lock>.reap removes a stale
// lock; a reaper dir left by a crash is cleared by the rules of a lock.
// Signals: INT, TERM and HUP while waiting release and exit 130, 143 and 129. While the command runs they are noted and
// acted on once it ends, so the lock stays held while the command runs (Ctrl-C in a terminal reaches the command
// itself). A hard kill (SIGKILL, or any kill from another process on Windows) runs nothing: the lock keeps a dead pid,
// and the next run takes it over at once.
// Env: HEAVY_LOCK_DIR (the lock dir itself, not a folder to put it in; default <temp dir>/heavy-<uid>.lock, one per
//        user; on POSIX the temp dir is TMPDIR, else /tmp (never TMP or TEMP); Windows names it after the user name),
//      HEAVY_POLL_S (poll seconds, a positive number, default 5),
//      HEAVY_FAKE_AVAIL_GB (test hook: pretend this much memory is free; "none" = probe fails),
//      HEAVY_FAKE_TOTAL_GB (test hook: pretend this much memory in total; "none" = probe fails),
//      HEAVY_FAKE_REAP_PAUSE_S (test hook: pause this long right after taking <lock>.reap),
//      GITHUB_ACTIONS (true on a GitHub runner: one job per machine, so the command runs at once),
//      HEAVY_SH_HELD (set for the command: the pid that holds the lock. A run under it runs its command at once while
//        that pid is alive and still owns the lock, so a nested call does not wait on its own ancestor; the outer
//        need-GB covers the nested one. A wrapped command waits for the run it started: if it finishes first, the
//        nested one runs without the lock).
import {
  accessSync, closeSync, constants as fsConstants, existsSync, mkdirSync, openSync, readFileSync, readdirSync,
  rmdirSync, statSync, unlinkSync, writeSync,
} from 'node:fs';
import { freemem, tmpdir, totalmem, userInfo } from 'node:os';
import path from 'node:path';
import { SetupError, capture, exitCodeOf, isMain, isZombie, resolveCommand, slash, start, withPathFirst } from './lib/proc.mjs';

const USAGE = 'usage: node scripts/heavy.mjs <need-GB> <command> [args...]';
const NUMBER = /^[0-9]+([.][0-9]+)?$/;
const POLL = /^[0-9]*[.]?[0-9]+$/;
const STALE_S = 10;
const GB = 1073741824;
const MAX_TIMER_MS = 2147483647;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const isWin = process.platform === 'win32';
const TRAILING_SEP = isWin ? /[/\\]$/ : /\/$/;
// What a virus scanner or the indexer holding the dir for a moment gives on Windows.
const RMDIR_AGAIN = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

const say = (message) => process.stderr.write(`heavy: ${message}\n`);

// fn's value, or fallback when it throws an fs error (one with a string code); any other error propagates.
function quietly(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    if (typeof err?.code !== 'string') throw err;
    return fallback;
  }
}

// The first INT, TERM or HUP while the lock is waited for or held, and the wake-up of the pause under way.
let noted = null;
let wake = null;

function note(signal) {
  if (noted === null) noted = signal;
  if (wake !== null) wake();
}

// Sleeps seconds; a noted signal ends the sleep at once.
function pause(seconds) {
  if (noted !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wake = null;
      resolve();
    };
    const timer = setTimeout(done, Math.min(seconds * 1000, MAX_TIMER_MS));
    wake = done;
  });
}

// A pid file's text as the bash version reads it with $(cat): trailing newlines dropped; '' when there is none.
const ownerOf = (text) => (text === null ? '' : text.replace(/\n+$/, ''));

// kill(pid, 0) returns for a live process and throws EPERM for another user's live one. A text that is no positive
// integer is dead: kill -0 0 signals the caller's own process group, which held such a lock forever. A zombie is dead
// too: kill(pid, 0) still returns for one.
function pidAlive(text) {
  const owner = ownerOf(text);
  if (!/^[1-9][0-9]*$/.test(owner)) return false;
  try {
    process.kill(Number(owner), 0);
    return !isZombie(Number(owner));
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/**
 * The lock's fs and process calls; tests wrap them. The fs calls throw as node:fs does.
 * @returns {{pid: number, mkdir(p: string): void, createExcl(p: string, text: string): void, read(p: string): string|null,
 *   unlink(p: string): void, rmdir(p: string): void, ageS(p: string): number|null, alive(text: string): boolean,
 *   afterReapClaim(): Promise<void>}}
 */
export function realOps(pid = process.pid) {
  return {
    pid,
    mkdir: (p) => mkdirSync(p),
    createExcl: (p, text) => {
      const fd = openSync(p, 'wx');
      try {
        writeSync(fd, text);
      } finally {
        closeSync(fd);
      }
    },
    read: (p) => quietly(() => readFileSync(p, 'utf8'), null),
    unlink: (p) => unlinkSync(p),
    rmdir: (p) => rmdirSync(p),
    ageS: (p) => quietly(() => (Date.now() - statSync(p).mtimeMs) / 1000, null),
    alive: pidAlive,
    afterReapClaim: () => {
      const seconds = process.env.HEAVY_FAKE_REAP_PAUSE_S;
      return seconds ? pause(Number(seconds)) : Promise.resolve();
    },
  };
}

const isOld = (ageS) => ageS !== null && ageS > STALE_S;

// Takes the dir lock: mkdir, then its pid file created with O_EXCL, so one process wins, then read back, which fails a
// claimer that stalled between creating and writing the file until it was cleared.
export function claim(lock, ops) {
  const pidFile = path.join(lock, 'pid');
  const text = `${ops.pid}\n`;
  return quietly(() => {
    ops.mkdir(lock);
    ops.createExcl(pidFile, text);
    return ops.read(pidFile) === text;
  }, false);
}

// True when the owner of the dir lock (the lock or the reaper dir) is gone: its pid is not running, or it never wrote
// a pid and the dir is older than STALE_S.
export function isStale(lock, ops) {
  const text = ops.read(path.join(lock, 'pid'));
  if (ownerOf(text) === '') return isOld(ops.ageS(lock));
  return !ops.alive(text);
}

// Removes the dir lock, judged stale, but not a claim made since: rmdir leaves a claimed dir alone, and the pid file
// goes only while it names a dead pid, or is empty and over STALE_S old (its claimer died between creating and
// writing it). Either kind keeps every claimer out until it is gone.
export function clearStale(lock, ops) {
  const pidFile = path.join(lock, 'pid');
  const text = ops.read(pidFile);
  const owner = ownerOf(text);
  if ((owner !== '' && !ops.alive(text)) || (owner === '' && text !== null && isOld(ops.ageS(pidFile)))) {
    quietly(() => ops.unlink(pidFile));
  }
  quietly(() => ops.rmdir(lock));
}

// Removes the dir (the lock or the reaper dir) only while its pid is ours. On Windows an rmdir held up for a moment is
// tried again, up to 5 times, 50 ms apart.
function unclaim(dir, ops) {
  const pidFile = path.join(dir, 'pid');
  if (ownerOf(ops.read(pidFile)) !== String(ops.pid)) return;
  quietly(() => ops.unlink(pidFile));
  for (let retry = 0; ; retry += 1) {
    try {
      ops.rmdir(dir);
      return;
    } catch (err) {
      if (typeof err?.code !== 'string') throw err;
      if (!isWin || !RMDIR_AGAIN.has(err.code) || retry === 5) return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

// Only one process at a time may remove a stale lock, so a late reaper cannot delete a lock that someone else just
// took. A reaper that crashed leaves its dir, cleared by the rules of a lock: a live reaper's dir is kept however old,
// as a reaper that stalled still acts once it resumes. Returns the live reaper's pid when another holds the reaper
// dir, so the wait can name it (a pid reused by a process that is no reaper holds every run here), else null.
export async function reap(lock, ops) {
  const reaper = `${lock}.reap`;
  if (!claim(reaper, ops)) {
    if (isStale(reaper, ops)) {
      clearStale(reaper, ops);
      return null;
    }
    return ownerOf(ops.read(path.join(reaper, 'pid'))) || null;
  }
  try {
    await ops.afterReapClaim();
    if (isStale(lock, ops)) clearStale(lock, ops);
  } finally {
    unclaim(reaper, ops);
  }
  return null;
}

// The wait loop's next step. missing counts the failed claims in a row that found no lock dir, this one included: one
// is a lock just released, which the next poll takes without a wait message; two in a row is a claim that itself
// fails (a full disk, a parent dir removed or made read-only), which the run says once.
/** @returns {'run'|'retry'|'retry-say'|'reap'|'wait'} */
export function nextStep({ claimed, exists, stale, missing }) {
  if (claimed) return 'run';
  if (!exists) return missing === 2 ? 'retry-say' : 'retry';
  return stale ? 'reap' : 'wait';
}

const isDir = (p) => quietly(() => statSync(p).isDirectory(), false);

function isWritableDir(dir) {
  return quietly(() => {
    if (!statSync(dir).isDirectory()) return false;
    accessSync(dir, fsConstants.W_OK);
    return true;
  }, false);
}

// The lock is a dir holding at most a pid file. Anything else at that path is never waited on or removed.
function isForeign(lock) {
  const info = quietly(() => statSync(lock), null);
  if (info === null) return false;
  if (!info.isDirectory()) return true;
  return quietly(() => readdirSync(lock), []).some((name) => name !== 'pid');
}

// The default lock, one per user; user is the uid on POSIX and the user name on Windows, which has no uid and whose
// temp dir is per user already. POSIX takes TMPDIR, else /tmp, as the bash version does, so a run of each shares it:
// os.tmpdir() would also read TMP and TEMP when TMPDIR is unset, and the two would then not exclude each other.
export function defaultLock(env, platform, user) {
  if (platform === 'win32') return path.win32.join(tmpdir(), `heavy-${user}.lock`);
  return path.posix.join(env.TMPDIR || '/tmp', `heavy-${user}.lock`);
}

function lockPath() {
  const given = process.env.HEAVY_LOCK_DIR;
  if (given) return given.replace(TRAILING_SEP, '');
  return defaultLock(process.env, process.platform, isWin ? userInfo().username : process.getuid());
}

// A bad value made the bash version's sleep fail at once, which turned the wait into a busy loop.
function pollSeconds() {
  const given = process.env.HEAVY_POLL_S || '5';
  if (!POLL.test(given) || !(Number(given) > 0)) {
    throw new SetupError(`HEAVY_POLL_S must be a positive number, got '${given}'`);
  }
  return Number(given);
}

// /proc/meminfo's text, or null where there is none (macOS, Windows).
const meminfo = () => quietly(() => readFileSync('/proc/meminfo', 'utf8'), null);

// A /proc/meminfo field (kB) in GB, or null when it is missing.
function meminfoGb(text, field) {
  const m = new RegExp(`^${field}:[ \\t]+([0-9]+)`, 'm').exec(text);
  return m === null ? null : (Number(m[1]) / 1048576).toFixed(2);
}

// macOS: free + inactive + speculative pages (os.freemem() counts free pages only, a fraction of it), or null.
function vmStatGb() {
  let out;
  try {
    out = capture('vm_stat', [], { trusted: true }).stdout.toString('utf8');
  } catch (err) {
    if (err instanceof SetupError) return null;
    throw err;
  }
  const size = /page size of ([0-9]+) bytes/.exec(out);
  if (size === null || Number(size[1]) === 0) return null;
  let pages = 0;
  for (const m of out.matchAll(/^Pages (?:free|inactive|speculative):[ \t]+([0-9]+)/gm)) pages += Number(m[1]);
  return ((pages * Number(size[1])) / GB).toFixed(2);
}

// Free GB as a decimal number, or null when it cannot be read; a fake value as given.
function availableGb() {
  const fake = process.env.HEAVY_FAKE_AVAIL_GB;
  if (fake) return fake === 'none' ? null : fake;
  const text = meminfo();
  if (text !== null) return meminfoGb(text, 'MemAvailable');
  if (process.platform === 'darwin') return vmStatGb();
  return (freemem() / GB).toFixed(2);
}

// Total GB of the machine as a decimal number, or null when it cannot be read; a fake value as given.
function totalGb() {
  const fake = process.env.HEAVY_FAKE_TOTAL_GB;
  if (fake) return fake === 'none' ? null : fake;
  const text = meminfo();
  if (text !== null) return meminfoGb(text, 'MemTotal');
  return (totalmem() / GB).toFixed(2);
}

/**
 * Starts the command with stdio inherited and resolves with its exit, 128 + n for signal n. forward: INT, TERM and HUP
 * are passed on to it (the runs without the lock; win32 has no HUP to send, so HUP goes as TERM); otherwise they stay
 * noted. A kill that throws is ignored: the child's exit still settles the run. A start failure (a throw, or an
 * 'error' event before 'spawn') is a SetupError; an 'error' after 'spawn' (a failed kill) is ignored.
 * @returns {Promise<number>}
 */
function runCommand({ resolved, name, args }, env, forward) {
  return new Promise((resolve, reject) => {
    const fail = (err) => new SetupError(`${name}: cannot start (${err.code})`);
    let child;
    try {
      child = start(resolved, args, { env });
    } catch (err) {
      reject(typeof err.code === 'string' ? fail(err) : err);
      return;
    }
    let spawned = false;
    child.once('spawn', () => {
      spawned = true;
    });
    const pass = (signal) => {
      try {
        if (isWin && signal === 'SIGHUP') child.kill();
        else child.kill(signal);
      } catch {
        // ENOSYS or EINVAL from the platform's kill
      }
    };
    if (forward) for (const signal of SIGNALS) process.on(signal, pass);
    let settled = false;
    const settle = (finish) => {
      if (settled) return;
      settled = true;
      if (forward) for (const signal of SIGNALS) process.off(signal, pass);
      finish();
    };
    child.on('error', (err) => {
      if (!spawned) settle(() => reject(fail(err)));
    });
    child.on('close', (code, signal) => settle(() => resolve(exitCodeOf(code, signal))));
  });
}

// Waits until the lock is ours: true, or false once a signal is noted.
async function takeLock(lock, poll, ops) {
  let announced = false;
  let reaperAnnounced = false;
  let missing = 0;
  for (;;) {
    const claimed = claim(lock, ops);
    const exists = !claimed && isDir(lock);
    missing = claimed || exists ? 0 : missing + 1;
    const stale = exists && isStale(lock, ops);
    const step = nextStep({ claimed, exists, stale, missing });
    switch (step) {
      case 'run':
        return true;
      case 'retry':
        break;
      case 'retry-say':
        say(`cannot create the lock ${slash(lock)} (disk full, or its parent dir gone or read-only?); still trying`);
        break;
      case 'reap': {
        const reaper = await reap(lock, ops);
        if (reaper !== null && !reaperAnnounced) {
          say(`waiting for pid ${reaper} to clear a stale lock (${slash(lock)}.reap)`);
          reaperAnnounced = true;
        }
        break;
      }
      case 'wait':
        if (!announced) {
          // A pid file is empty for the moment between its claim and its write.
          say(`waiting for lock held by pid ${ownerOf(ops.read(path.join(lock, 'pid'))) || '?'} (${slash(lock)})`);
          announced = true;
        }
        break;
      default:
        throw new Error(`heavy: unknown step ${step}`);
    }
    await pause(poll);
    if (noted !== null) return false;
  }
}

// Waits until need-GB are free: true, or false once a signal is noted. Memory that cannot be read is said and not
// waited for.
async function memoryWait(needGb, poll) {
  let said = false;
  for (;;) {
    const avail = availableGb();
    if (avail === null || !NUMBER.test(avail)) {
      say('cannot read available memory; running without the memory wait');
      return true;
    }
    if (Number(avail) >= Number(needGb)) return true;
    if (!said) {
      say(`waiting for ${needGb} GB free memory (now ${avail} GB)`);
      said = true;
    }
    await pause(poll);
    if (noted !== null) return false;
  }
}

// The lock, then the memory, then the command; the lock and the reaper dir are released on every way out.
async function runLocked(command, env, { lock, poll, needGb, ops }) {
  noted = null;
  for (const signal of SIGNALS) process.on(signal, note);
  try {
    if (!(await takeLock(lock, poll, ops))) return exitCodeOf(null, noted);
    if (!(await memoryWait(needGb, poll))) return exitCodeOf(null, noted);
    const code = await runCommand(command, { ...env, HEAVY_SH_HELD: String(process.pid) }, false);
    return noted === null ? code : exitCodeOf(null, noted);
  } finally {
    unclaim(lock, ops);
    unclaim(`${lock}.reap`, ops);
    for (const signal of SIGNALS) process.off(signal, note);
  }
}

/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  if (argv.length < 2) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const [needGb, name, ...args] = argv;
  if (!NUMBER.test(needGb)) throw new SetupError(`need-GB must be a number, got '${needGb}'`);
  const bin = path.join(process.cwd(), 'node_modules', '.bin');
  const env = existsSync(bin) ? withPathFirst(process.env, bin) : process.env;
  const resolved = resolveCommand(name, { env });
  if (resolved === null) throw new SetupError(`${name}: command not found`);
  const command = { resolved, name, args };
  if (process.env.GITHUB_ACTIONS === 'true') return runCommand(command, env, true);

  const lock = lockPath();
  const poll = pollSeconds();
  const parent = path.dirname(lock);
  if (!isWritableDir(parent)) throw new SetupError(`lock parent dir does not exist or is not writable: ${slash(parent)}`);
  if (isForeign(lock)) {
    throw new SetupError(`${slash(lock)} is not a heavy lock (HEAVY_LOCK_DIR names the lock itself, not a folder for it)`);
  }
  // An unreadable total skips this check; the memory wait still applies.
  const total = totalGb();
  if (total !== null && NUMBER.test(total) && Number(needGb) > Number(total)) {
    throw new SetupError(`needs ${needGb} GB but this machine has ${total} GB in total; lower need-GB`);
  }
  const ops = realOps();
  // Nested under a run that still holds this lock: waiting would wait on our own ancestor.
  const held = process.env.HEAVY_SH_HELD;
  if (held && ownerOf(ops.read(path.join(lock, 'pid'))) === held && ops.alive(held)) return runCommand(command, env, true);
  return runLocked(command, env, { lock, poll, needGb, ops });
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err instanceof SetupError ? `heavy: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
