// @ts-check
// trunk's one git call point. git comes from the trusted lookup of ../proc.mjs (absolute PATH entries outside
// node_modules/.bin, .exe or .com on win32, never the current folder) and runs with argv, no shell, cwd the root,
// stdin ignored unless input is given, and git's own repo variables removed from the env. Every call states what
// becomes of git's stderr, and checks for a noted signal before and after. Calls that would push, rebase, reset, force
// or delete an unmerged branch are refused here, whoever asks. Importing it runs nothing.
import { SetupError, exitCodeOf, resolveCommand, start } from '../proc.mjs';
import { lines } from '../text.mjs';
import { checkpoint, err } from './io.mjs';

const isWin = process.platform === 'win32';
const MAX_OUTPUT = 256 * 1024 * 1024;
const REFUSED_COMMANDS = ['push', 'rebase', 'reset'];

/** @typedef {{file: string, env: NodeJS.ProcessEnv}} GitInfo */
/** @typedef {{root: string, git: GitInfo, io: import('./io.mjs').Io}} GitCtx */
/** @typedef {{code: number, out: string, err: string}} GitResult */
/** @typedef {'drop'|'merge'|'pass'} StderrPolicy */

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd trunk's scripts/ folder: the lookup never searches a folder, and the caller's may be gone
 * @returns {string} the absolute path of the git to run
 */
export function gitFile(env, cwd) {
  const found = resolveCommand('git', { env, cwd, trusted: true });
  if (found === null) throw new SetupError('git not found on PATH; see the Requirements section of the groundwork README');
  return found.file;
}

/**
 * UTF-8 text with one carriage return dropped before each line end.
 * @param {Buffer[]} chunks
 */
function decode(chunks) {
  return Buffer.concat(chunks).toString('utf8').replace(/\r(?=\n|$)/g, '');
}

/**
 * Runs git to its end. A start that fails (a throw, or an 'error' before 'spawn') is a SetupError; an 'error' after
 * 'spawn' is ignored, as the child's close still settles the run.
 * @param {string} file
 * @param {string[]} argv
 * @param {{cwd: string, env: NodeJS.ProcessEnv, input?: string, stderr: StderrPolicy}} opts
 * @returns {Promise<GitResult>}
 */
function runGit(file, argv, { cwd, env, input, stderr }) {
  return new Promise((resolve, reject) => {
    /** @param {{code?: unknown}} e */
    const fail = (e) => new SetupError(`git: cannot start (${e.code})`);
    /** @type {ReturnType<typeof start>} */
    let child;
    try {
      child = start({ kind: 'direct', file }, argv, { env, cwd, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(typeof e?.code === 'string' ? fail(e) : e);
      return;
    }
    let spawned = false;
    child.once('spawn', () => {
      spawned = true;
    });
    /** @type {Buffer[]} */
    const outChunks = [];
    /** @type {Buffer[]} */
    const errChunks = [];
    let size = 0;
    let over = false;
    /** @param {Buffer[]} into */
    const take = (into) => (/** @type {Buffer} */ chunk) => {
      size += chunk.length;
      if (size <= MAX_OUTPUT) into.push(chunk);
      else if (!over) {
        over = true;
        child.kill();
      }
    };
    child.stdout?.on('data', take(outChunks));
    child.stderr?.on('data', take(stderr === 'merge' ? outChunks : errChunks));
    if (input !== undefined) {
      // git may exit without reading all of it; its exit code tells what happened.
      child.stdin?.on('error', () => {});
      child.stdin?.end(input);
    }
    let settled = false;
    /** @param {() => void} finish */
    const settle = (finish) => {
      if (settled) return;
      settled = true;
      finish();
    };
    child.on('error', (e) => {
      if (!spawned) settle(() => reject(fail(e)));
    });
    child.on('close', (code, signal) => settle(() => {
      if (over) reject(new SetupError('git: output over 256 MiB'));
      else resolve({ code: exitCodeOf(code, signal), out: decode(outChunks), err: decode(errChunks) });
    }));
  });
}

/**
 * The names `git rev-parse --local-env-vars` prints (GIT_DIR, GIT_WORK_TREE and the like, which git exports to hooks)
 * removed from env, compared case-blind on win32, and LC_ALL=C added so git's messages stay English.
 * @param {string} file
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd the folder git runs in: trunk's scripts/ folder, never the caller's, which may be gone
 * @returns {Promise<NodeJS.ProcessEnv>}
 */
export async function gitEnvOf(file, env, cwd) {
  const r = await runGit(file, ['rev-parse', '--local-env-vars'], { cwd, env, stderr: 'drop' });
  const names = new Set(lines(r.out).concat('LC_ALL').map((name) => (isWin ? name.toUpperCase() : name)));
  /** @type {NodeJS.ProcessEnv} */
  const kept = {};
  for (const [key, value] of Object.entries(env)) if (!names.has(isWin ? key.toUpperCase() : key)) kept[key] = value;
  kept.LC_ALL = 'C';
  return kept;
}

/**
 * Where the command word is: past the leading -C <x> and -c <x> pairs and --<option> words.
 * @param {string[]} args
 */
function commandAt(args) {
  let i = 0;
  while (i < args.length) {
    if ((args[i] === '-C' || args[i] === '-c') && i + 1 < args.length) i += 2;
    else if (args[i].startsWith('--')) i += 1;
    else break;
  }
  return i;
}

/**
 * True for a call trunk never makes: push, rebase or reset, any --force, a short option cluster holding f, or branch
 * with one holding D. Leading -C <x> and -c <x> pairs and --<option> words are skipped to find the command; options
 * end at --.
 * @param {string[]} args
 */
function isRefused(args) {
  const i = commandAt(args);
  const command = args[i];
  const words = args.slice(i);
  const end = words.indexOf('--');
  const options = end === -1 ? words : words.slice(0, end);
  return REFUSED_COMMANDS.includes(command)
    || words.some((w) => w === '--force' || w.startsWith('--force'))
    || options.some((w) => /^-[a-zA-Z]*f[a-zA-Z]*$/.test(w))
    || (command === 'branch' && options.some((w) => /^-[a-zA-Z]*D[a-zA-Z]*$/.test(w)));
}

/**
 * Throws for a call without a stderr policy (a bug) and for one trunk never makes.
 * @param {string[]} args
 * @param {string} stderr
 */
function checkCall(args, stderr) {
  if (stderr !== 'drop' && stderr !== 'merge' && stderr !== 'pass') throw new Error(`git: no stderr policy for ${args.join(' ')}`);
  if (isRefused(args)) {
    throw new Error(`trunk.mjs: refused git ${args.join(' ')} (trunk never pushes, rebases, resets, forces or deletes unmerged branches)`);
  }
}

/**
 * Runs git -C repo with args. stderr: 'drop' discards git's stderr, 'merge' puts it into out, 'pass' prints it through
 * err() once git ends; err holds it for drop and pass and is empty for merge. cache (read-only scans only) answers a
 * repeated (repo, args) from the first call, with the same checkpoints and the stored stderr printed again for pass.
 * @param {GitCtx} ctx
 * @param {string} repo
 * @param {string[]} args
 * @param {{stderr: StderrPolicy, input?: string, cache?: Map<string, GitResult>}} opts
 * @returns {Promise<GitResult>}
 */
export async function git(ctx, repo, args, { stderr, input, cache }) {
  checkCall(args, stderr);
  const key = JSON.stringify([repo, stderr, input ?? null, args]);
  checkpoint(ctx.io);
  const argv = ['-C', repo, ...(isWin ? ['-c', 'core.longpaths=true'] : []), ...args];
  const r = cache?.get(key) ?? (await runGit(ctx.git.file, argv, { cwd: ctx.root, env: ctx.git.env, input, stderr }));
  if (stderr === 'pass') for (const line of lines(r.err)) err(ctx.io, line);
  checkpoint(ctx.io);
  cache?.set(key, r);
  return r;
}

/**
 * @param {string} s
 * @returns {string[]} the NUL-separated items of s, without the empty one after the last NUL
 */
export function zSplit(s) {
  if (s === '') return [];
  const items = s.split('\0');
  if (items[items.length - 1] === '') items.pop();
  return items;
}
