// @ts-check
// trunk's output, exits, signals and cleanup. Every stateful function takes the one io object makeIo() returns, which
// main makes first and every command reaches as ctx.io. Signal handlers only note the first signal; the git and tool
// runners check it before and after each child (checkpoint) and end the run with Interrupted, so the child that was
// running finishes first, as a shell runs its trap only once the foreground command ends. Importing it runs nothing.
import { openSync, writeSync } from 'node:fs';

const SIGNALS = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] : ['SIGINT', 'SIGTERM', 'SIGHUP'];
/** @type {Record<string, number>} */
const SIGNAL_CODES = { SIGINT: 130, SIGTERM: 143, SIGBREAK: 143, SIGHUP: 129 };
// Bare when every character means itself to every shell; quoted when only these could change it there.
const BARE = /^[A-Za-z0-9/._:@=+-]+$/;
// ", $, backtick, % and ! keep a meaning inside double quotes in some shell; PowerShell also reads U+201C, U+201D and
// U+201E as a double quote.
const UNQUOTABLE = /["$`%!“”„]/;

/**
 * @typedef {{signal: string|null, exits: Array<() => unknown>, merging: boolean, logFd: number|null,
 *   stdoutGone: boolean, cleaning: boolean}} Io
 */

/** An exit code (1, 2 or 3) from deep code, thrown after its Stop or Refused line. */
export class TrunkExit extends Error {
  /** @param {number} code */
  constructor(code) {
    super(`trunk exit ${code}`);
    this.name = 'TrunkExit';
    this.code = code;
  }
}

/** The run stops at a checkpoint after a signal. */
export class Interrupted extends Error {
  /** @param {string} signal */
  constructor(signal) {
    super(`interrupted by ${signal}`);
    this.name = 'Interrupted';
    this.signal = signal;
  }
}

/** @returns {Io} the run's state: no signal yet, no cleanup, no log, stdout there */
export function makeIo() {
  return { signal: null, exits: [], merging: false, logFd: null, stdoutGone: false, cleaning: false };
}

/**
 * Writes line and a newline to stdout (skipped once its reader is gone) and to the open log.
 * @param {Io} io
 * @param {string} line
 */
export function out(io, line) {
  const text = `${line}\n`;
  if (!io.stdoutGone) process.stdout.write(text);
  if (io.logFd !== null) writeSync(io.logFd, text);
}

/**
 * Writes line to stderr; while a merge logs, to stdout and the log instead, so the log holds both in order.
 * @param {Io} io
 * @param {string} line
 */
export function err(io, line) {
  if (io.merging) out(io, line);
  else process.stderr.write(`${line}\n`);
}

/**
 * Appends every later line to file and sends err() lines to stdout: a merge's output mode.
 * @param {Io} io
 * @param {string} file
 */
export function openLog(io, file) {
  io.logFd = openSync(file, 'a');
  io.merging = true;
}

/**
 * @param {Io} io
 * @returns {boolean} true once stdout's reader went away (out() then writes only the log)
 */
export function stdoutGone(io) {
  return io.stdoutGone;
}

/**
 * The text as one shell word a person can type in bash, PowerShell or cmd: bare, or in double quotes; null when no
 * quoting keeps it as it is in all of them (the hint then names the value in a sentence instead).
 * @param {string} s
 * @returns {string|null}
 */
export function shellArg(s) {
  if (BARE.test(s)) return s;
  return UNQUOTABLE.test(s) ? null : `"${s}"`;
}

/**
 * Adds fn to the cleanup run at the end, the last added first.
 * @param {Io} io
 * @param {() => unknown} fn
 */
export function onExit(io, fn) {
  io.exits.push(fn);
}

/**
 * Runs the cleanup stack, the last added first, with checkpoints off. Each step runs even after one throws; the first
 * throw is rethrown at the end.
 * @param {Io} io
 */
export async function runExit(io) {
  io.cleaning = true;
  /** @type {unknown[]} */
  const thrown = [];
  for (let fn = io.exits.pop(); fn !== undefined; fn = io.exits.pop()) {
    try {
      await fn();
    } catch (e) {
      thrown.push(e);
    }
  }
  if (thrown.length > 0) throw thrown[0];
}

/**
 * Notes the first of SIGINT, SIGTERM, SIGHUP (and SIGBREAK on win32) in io, and stdout's reader going away (node
 * reports EPIPE where a shell would get SIGPIPE, EIO for a terminal hung up): the run goes on writing the log. Any
 * other stdout error (a full disk under a redirect) is named once on stderr; the exit code stays the run's. stderr
 * likewise: once its reader is gone it just gets no more lines, and any other error is named once on stdout.
 * @param {Io} io
 */
export function watchSignals(io) {
  /** @param {string} signal */
  const note = (signal) => {
    if (io.signal === null) io.signal = signal;
  };
  for (const signal of SIGNALS) process.on(signal, note);
  process.stdout.on('error', streamFault('stdout', process.stderr, () => {
    io.stdoutGone = true;
  }));
  process.stderr.on('error', streamFault('stderr', process.stdout, () => {}));
}

/**
 * The 'error' listener of one output stream: a reader gone (EPIPE, EIO) calls gone; any other code is named once on
 * the other stream.
 * @param {string} name
 * @param {NodeJS.WriteStream} other
 * @param {() => void} gone
 */
function streamFault(name, other, gone) {
  let told = false;
  return (/** @type {{code?: unknown}} */ e) => {
    const code = String(e?.code);
    if (code === 'EPIPE' || code === 'EIO') gone();
    else if (!told) {
      told = true;
      other.write(`trunk: ${name} ${code}\n`);
    }
  };
}

/**
 * @param {Io} io
 * @returns {string|null} the first signal noted, or null
 */
export function pending(io) {
  return io.signal;
}

/**
 * Throws Interrupted once a signal is noted; never during the cleanup.
 * @param {Io} io
 */
export function checkpoint(io) {
  if (io.signal !== null && !io.cleaning) throw new Interrupted(io.signal);
}

/**
 * @param {string} signal
 * @returns {number} the exit code a shell gives for that signal (SIGBREAK as SIGTERM)
 */
export function exitCodeFor(signal) {
  if (!Object.hasOwn(SIGNAL_CODES, signal)) throw new Error(`exitCodeFor: no exit code for ${signal}`);
  return SIGNAL_CODES[signal];
}
