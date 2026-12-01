// @ts-check
// trunk's runner for every child that is not git: the gates of a merge and the Weft CLI. Each starts from an absolute
// path through start() of ../proc.mjs, with no shell, and checks for a noted signal before and after. Also the free
// port a merge's gates get. Importing it runs nothing.
import { randomInt } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { SetupError, exitCodeOf, start } from '../proc.mjs';
import { checkpoint } from './io.mjs';

// Ports a gate's dev server may take: away from the usual dev ports, tried at random this many times.
const PORT_LOW = 20000;
const PORT_HIGH = 30000;
const PORT_TRIES = 20;
// A connect still pending after this long finds no listener: Windows reports a refused loopback connect only after a
// second or two.
const CONNECT_WAIT_MS = 1000;

/** @typedef {'pipe'|'ignore'|'inherit'|Array<'pipe'|'ignore'|'inherit'|number>} StdioOptions */

/**
 * Starts file and settles once with what the child did. onStartFailure gets a start that failed (a throw, or an
 * 'error' before 'spawn'); an 'error' after 'spawn' is ignored, as the child's close still settles it.
 * @template T
 * @param {string} file
 * @param {string[]} args
 * @param {{cwd: string, env: NodeJS.ProcessEnv, stdio: StdioOptions}} opts
 * @param {{onStart(child: ReturnType<typeof start>): void, onClose(code: number): T,
 *   onStartFailure(e: {code?: unknown}): T | Error}} how
 * @returns {Promise<T>}
 */
function settleChild(file, args, { cwd, env, stdio }, how) {
  return new Promise((resolve, reject) => {
    /** @param {T | Error} value */
    const finish = (value) => (value instanceof Error ? reject(value) : resolve(value));
    /** @type {ReturnType<typeof start>} */
    let child;
    try {
      child = start({ kind: 'direct', file }, args, { cwd, env, stdio });
    } catch (e) {
      if (typeof e?.code !== 'string') reject(e);
      else finish(how.onStartFailure(e));
      return;
    }
    let spawned = false;
    let settled = false;
    child.once('spawn', () => {
      spawned = true;
    });
    how.onStart(child);
    child.on('error', (e) => {
      if (spawned || settled) return;
      settled = true;
      finish(how.onStartFailure(/** @type {{code?: unknown}} */ (e)));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      finish(how.onClose(exitCodeOf(code, signal)));
    });
  });
}

/**
 * Runs argv (argv[0] an absolute path) to its end and resolves with its exit code, 128 + n for signal n. A start that
 * fails is a SetupError naming the program.
 * @param {string[]} argv
 * @param {{cwd: string, env: NodeJS.ProcessEnv, stdio: StdioOptions, io: import('./io.mjs').Io}} opts
 * @returns {Promise<number>}
 */
export async function runChild(argv, { cwd, env, stdio, io }) {
  const [file, ...args] = argv;
  checkpoint(io);
  const code = await settleChild(file, args, { cwd, env, stdio }, {
    onStart: () => {},
    onClose: (c) => c,
    onStartFailure: (e) => new SetupError(`${path.basename(file)}: cannot start (${e.code})`),
  });
  checkpoint(io);
  return code;
}

/**
 * Runs a tool (the Weft CLI) and resolves with its exit code and stdout. A tool that cannot start gives code 127 and
 * no output, never an error: a failing optional tool never ends a merge.
 * @param {string} file
 * @param {string[]} args
 * @param {{cwd: string, env: NodeJS.ProcessEnv, io: import('./io.mjs').Io}} opts
 * @returns {Promise<{code: number, stdout: string}>}
 */
export async function captureTool(file, args, { cwd, env, io }) {
  /** @type {Buffer[]} */
  const chunks = [];
  checkpoint(io);
  const r = await settleChild(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] }, {
    onStart: (child) => child.stdout?.on('data', (/** @type {Buffer} */ c) => chunks.push(c)),
    onClose: (code) => ({ code, stdout: Buffer.concat(chunks).toString('utf8') }),
    onStartFailure: () => ({ code: 127, stdout: '' }),
  });
  checkpoint(io);
  return r;
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {number} port
 * @returns {Promise<boolean>} true when a server can bind 127.0.0.1:port and close it again
 */
function canBind(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/**
 * @param {number} port
 * @returns {Promise<boolean>} true when a connect to 127.0.0.1:port completes in time: something listens there (a
 *   server on every address can sit beside a bind to 127.0.0.1 on some systems)
 */
function answers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    /** @type {NodeJS.Timeout|undefined} */
    let timer;
    const done = (/** @type {boolean} */ answered) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answered);
    };
    timer = setTimeout(() => done(false), CONNECT_WAIT_MS);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * A port in 20000-29999 nothing uses: one a server can bind on 127.0.0.1 and nothing answers on.
 * @returns {Promise<number|null>} null when every port tried was taken
 */
export async function pickPort() {
  for (let i = 0; i < PORT_TRIES; i += 1) {
    const port = randomInt(PORT_LOW, PORT_HIGH);
    if ((await canBind(port)) && !(await answers(port))) return port;
  }
  return null;
}
