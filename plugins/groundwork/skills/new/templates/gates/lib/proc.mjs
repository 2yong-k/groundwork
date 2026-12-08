// The only command resolver, child spawner and path-compare helper every shipped script uses:
// paths are compared through canon, samePath and isUnder here, never as raw strings. It also holds the hidden prompt
// that secret.mjs and cli.mjs's store mode share.
// scripts/lib/trunk/paths.mjs imports canon, samePath, isUnder and slash from this file; heavy.mjs and lib/trunk/lock.mjs
// take isZombie for their lock holders.
// Node stdlib only; importing it runs nothing and prints nothing.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants } from 'node:os';

const isWin = process.platform === 'win32';

// A setup problem (a missing tool, a refused binary, a bad argument): entries print its message and exit 2.
export class SetupError extends Error {}
SetupError.prototype.name = 'SetupError';

// Whether pid is a Linux zombie: it has exited, but its parent never reaps it, as when it was handed to a container's
// PID 1 that is no init (tail -f /dev/null). kill(pid, 0) still succeeds for one, so a lock it held looked held
// forever. False wherever /proc cannot say: macOS, Windows, a /proc mounted with hidepid.
export function isZombie(pid) {
  if (process.platform !== 'linux') return false;
  try {
    // '<pid> (<comm>) <state> …': comm may hold spaces and parentheses, so the state follows the last ')'.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const state = stat.slice(stat.lastIndexOf(')') + 1).trimStart()[0];
    return state === 'Z' || state === 'X';
  } catch {
    return false;
  }
}

// A child's exit as a shell reports it: its code, or 128 + the number of the signal that ended it.
// Having neither is a caller bug: a plain Error, never a NaN status.
export function exitCodeOf(code, signal) {
  if (typeof code === 'number') return code;
  const n = constants.signals[signal];
  if (typeof n !== 'number') {
    throw new Error(`exitCodeOf: neither an exit code nor a known signal (${code}, ${signal})`);
  }
  return 128 + n;
}

// A copy of env with dir first on PATH. On win32 the first spelling of the key is kept and the others dropped.
export function withPathFirst(env, dir) {
  const out = { ...env };
  let key = 'PATH';
  if (isWin) {
    const spellings = Object.keys(out).filter((k) => k.toLowerCase() === 'path');
    if (spellings.length > 0) key = spellings[0];
    for (const k of spellings.slice(1)) delete out[k];
  }
  const old = out[key];
  out[key] = old === undefined || old === '' ? dir : dir + path.delimiter + old;
  return out;
}

// The absolute native path: . and .. folded against the cwd, then the realpath of the longest existing prefix
// with the rest kept, so a folder that is gone still compares.
export function canon(p) {
  const abs = path.resolve(p);
  const cut = [];
  let at = abs;
  for (;;) {
    try {
      return path.join(realpathSync.native(at), ...cut);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
    }
    const up = path.dirname(at);
    if (up === at) return abs;
    cut.unshift(path.basename(at));
    at = up;
  }
}

// path.relative is case-blind on win32.
export function samePath(a, b) {
  return path.relative(canon(a), canon(b)) === '';
}

// True when p is dir or lies below it, judged by whole path segments.
export function isUnder(p, dir) {
  const r = path.relative(canon(dir), canon(p));
  return r === '' || (!path.isAbsolute(r) && r.split(path.sep)[0] !== '..');
}

// The display form: / for \ on win32; on POSIX a \ is a file-name character and stays.
export function slash(p) {
  return isWin ? p.replaceAll('\\', '/') : p;
}

// Whether the module at importMetaUrl is the script node was started with.
export function isMain(importMetaUrl) {
  const started = process.argv[1];
  if (started === undefined || started === '') return false;
  return samePath(started, fileURLToPath(importMetaUrl));
}

// --- Resolving and starting commands ---
// The only variables read from any env are PATH, SystemRoot, LOCALAPPDATA and CLAUDE_CODE_EXECPATH, and no
// variable picks which binary runs (findRg takes CLAUDE_CODE_EXECPATH only when no trusted PATH entry holds rg).

/** @typedef {{kind: 'node'|'direct'|'batch', file: string, argv0?: string}} Resolved */

const JS_EXTS = ['.mjs', '.cjs', '.js'];
const WIN_EXTS = ['.com', '.exe', '.bat', '.cmd'];
const TRUSTED_WIN_EXTS = ['.com', '.exe'];
const MAX_BUFFER = 512 * 1024 * 1024;
// cross-spawn 7.0.x lib/util/escape.js: every character cmd.exe gives a meaning to, plus the character after each %.
// cmd's phase 1 reads a variable name up to the next % or :, so with only the % escaped %OS:W=w% still expands; with
// the next character escaped too, every name it can read starts with ^ and is never defined.
const META = /[()\][%!^"`<>&|;, *?]|(?<=%)[^]/g;

// win32 variable names are case-blind: the first key spelt any way counts.
function envValue(env, name) {
  if (!isWin) return env[name];
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

const extOf = (file) => path.extname(file).toLowerCase();

// Any error (gone, a loop, no permission) means not a file.
function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isExecutable(file) {
  try {
    accessSync(file, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function byWinExt(file) {
  const ext = extOf(file);
  if (ext === '.exe' || ext === '.com') return { kind: 'direct', file };
  if (ext === '.cmd' || ext === '.bat') return { kind: 'batch', file };
  return null;
}

// Rule 2: a name holding a separator is a path against cwd.
function resolvePathName(name, cwd) {
  const file = path.resolve(cwd, name);
  if (!isFile(file)) return null;
  if (JS_EXTS.includes(extOf(file))) return { kind: 'node', file };
  if (isWin) {
    const found = byWinExt(file);
    if (found === null) {
      throw new SetupError(`${name}: Windows runs only .exe, .com, .cmd, .bat or a node script, not ${slash(file)}`);
    }
    return found;
  }
  if (!isExecutable(file)) throw new SetupError(`${name}: ${slash(file)} is not executable`);
  return { kind: 'direct', file };
}

// Rule 3: the first candidate in entry that is a regular file (POSIX: with the exec bit), or null.
function candidateIn(entry, name, trusted) {
  if (!isWin) {
    const file = path.join(entry, name);
    return isFile(file) && isExecutable(file) ? { kind: 'direct', file } : null;
  }
  const names = WIN_EXTS.includes(extOf(name)) ? [name] : WIN_EXTS.map((ext) => name + ext);
  for (const candidate of names) {
    if (trusted && !TRUSTED_WIN_EXTS.includes(extOf(candidate))) continue;
    const file = path.join(entry, candidate);
    if (isFile(file)) return byWinExt(file);
  }
  return null;
}

// Rule 4: the last two segments are node_modules and .bin, as spelt or behind a link or an 8.3 name.
function isDependencyBin(entry) {
  const endsInBin = (p) => {
    const parts = p.split(path.sep);
    if (parts[parts.length - 1] === '') parts.pop();
    const tail = parts.slice(-2).map((s) => (isWin ? s.toLowerCase() : s));
    return tail.length === 2 && tail[0] === 'node_modules' && tail[1] === '.bin';
  };
  return endsInBin(path.resolve(entry)) || endsInBin(canon(entry));
}

// Rule 5: the WSL launcher sits in System32 or in the WindowsApps folder.
function refuseWslBash(name, found, env) {
  const lower = name.toLowerCase();
  if (lower !== 'bash' && lower !== 'bash.exe') return;
  const systemRoot = envValue(env, 'SystemRoot');
  const localAppData = envValue(env, 'LOCALAPPDATA');
  const launcherDirs = [];
  if (systemRoot) launcherDirs.push(path.join(systemRoot, 'System32'));
  if (localAppData) launcherDirs.push(path.join(localAppData, 'Microsoft', 'WindowsApps'));
  const dir = path.dirname(found.file);
  if (launcherDirs.some((launcherDir) => samePath(dir, launcherDir))) {
    throw new SetupError(`${name}: ${slash(found.file)} is the WSL launcher, not Git Bash`);
  }
}

/**
 * Where name runs from, or null when it is not found. Throws SetupError for a refused match: a win32 bash that is
 * the WSL launcher, a win32 path name with another extension, a POSIX path name without the exec bit.
 * trusted (git, rg, gitleaks inside gates and trunk) skips node_modules/.bin entries and, on win32, all but .exe/.com.
 * @returns {Resolved | null}
 */
export function resolveCommand(name, { env = process.env, cwd = process.cwd(), trusted = false } = {}) {
  if (name === 'node') return { kind: 'direct', file: process.execPath };
  if (name.includes('/') || name.includes('\\')) return resolvePathName(name, cwd);
  // The cwd is never searched: only absolute entries count.
  const entries = (envValue(env, 'PATH') ?? '').split(path.delimiter).filter((e) => e !== '' && path.isAbsolute(e));
  for (const entry of entries) {
    const found = candidateIn(entry, name, trusted);
    if (found === null || (trusted && isDependencyBin(entry))) continue;
    if (isWin) refuseWslBash(name, found, env);
    return found;
  }
  return null;
}

// cross-spawn's line for cmd.exe /s /c, with META's extra caret after each %: the file escaped once, each argument
// MSVCRT-quoted and escaped twice, since a forwarding .cmd parses %* again. The lookbehinds keep a long run of
// backslashes linear.
export function batchLine(file, args) {
  const caret = (s) => s.replace(META, '^$&');
  const quoted = args.map((arg) => {
    if (/[\0\r\n]/.test(arg)) {
      throw new SetupError(`${path.win32.basename(file)}: cmd.exe cannot pass an argument holding NUL, CR or LF`);
    }
    const msvcrt = arg.replace(/(?<!\\)(\\*)"/g, '$1$1\\"').replace(/(?<!\\)(\\*)$/, '$1$1');
    return caret(caret(`"${msvcrt}"`));
  });
  return '"' + [caret(file), ...quoted].join(' ') + '"';
}

// The program, argv and options start and capture hand to spawn and spawnSync.
function spawnPlan(resolved, args, { env = process.env, cwd, stdio }) {
  const childEnv = { ...env };
  if (isWin) {
    for (const key of Object.keys(childEnv)) {
      if (key.toLowerCase() === 'nodefaultcurrentdirectoryinexepath') delete childEnv[key];
    }
    childEnv.NoDefaultCurrentDirectoryInExePath = '1';
  }
  const options = { shell: false, windowsHide: true, cwd, stdio, env: childEnv };
  const { kind, file } = resolved;
  if (kind === 'node') return { program: process.execPath, argv: [file, ...args], options };
  if (kind === 'direct') {
    if (resolved.argv0 !== undefined) options.argv0 = resolved.argv0;
    return { program: file, argv: args, options };
  }
  if (kind === 'batch') {
    // This process's SystemRoot, never ComSpec or the child's env: neither may pick the shell.
    // A relative one would name a cmd.exe below the cwd, so it counts as unset.
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot || !path.isAbsolute(systemRoot)) {
      throw new SetupError(`${path.win32.basename(file)}: SystemRoot is not set, so cmd.exe cannot be found`);
    }
    options.windowsVerbatimArguments = true;
    const cmd = path.join(systemRoot, 'System32', 'cmd.exe');
    return { program: cmd, argv: ['/d', '/v:off', '/s', '/c', batchLine(file, args)], options };
  }
  throw new TypeError(`start: unknown kind ${kind}`);
}

/** @returns {import('node:child_process').ChildProcess} */
export function start(resolved, args, { env, cwd, stdio = 'inherit' } = {}) {
  const { program, argv, options } = spawnPlan(resolved, args, { env, cwd, stdio });
  return spawn(program, argv, options);
}

// spawn throws, instead of emitting 'error', for an errno such as E2BIG or ENAMETOOLONG and for an argument it refuses (a NUL byte);
// spawnSync throws only for the refused argument (errnos come back in r.error). A string code is that SetupError; anything else as is.
function startError(name, err) {
  return typeof err.code === 'string' ? new SetupError(`${name}: cannot start (${err.code})`) : err;
}

/** @returns {Promise<number>} the exit code, 128 + n for signal n */
export function run(argv, { env, cwd, stdio = 'inherit', trusted = false } = {}) {
  return new Promise((resolve, reject) => {
    const [name, ...args] = argv;
    const resolved = resolveCommand(name, { env, cwd, trusted });
    if (resolved === null) throw new SetupError(`${name}: command not found`);
    let child;
    try {
      child = start(resolved, args, { env, cwd, stdio });
    } catch (err) {
      throw startError(name, err);
    }
    child.on('error', (err) => reject(new SetupError(`${name}: cannot start (${err.code})`)));
    child.on('close', (code, signal) => resolve(exitCodeOf(code, signal)));
  });
}

/**
 * Runs name to the end. stdin is input when given, else ignored (end of file).
 * @returns {{status: number, stdout: Buffer, stderr: Buffer}} the output whole, never decoded or truncated
 */
export function capture(name, args, { env, cwd, input, trusted = false, timeout } = {}) {
  const resolved = resolveCommand(name, { env, cwd, trusted });
  if (resolved === null) throw new SetupError(`${name}: command not found`);
  const stdio = [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'];
  const { program, argv, options } = spawnPlan(resolved, args, { env, cwd, stdio });
  let r;
  try {
    r = spawnSync(program, argv, { ...options, maxBuffer: MAX_BUFFER, timeout, input });
  } catch (err) {
    throw startError(name, err);
  }
  if (r.error) {
    const { code } = r.error;
    if (code === 'ETIMEDOUT') throw new SetupError(`${name}: timed out after ${timeout} ms`);
    if (code === 'ENOBUFS') throw new SetupError(`${name}: output over 512 MiB`);
    throw new SetupError(`${name}: cannot start (${code})`);
  }
  return { status: exitCodeOf(r.status, r.signal), stdout: r.stdout, stderr: r.stderr };
}

const ENTER = new Set(['\r', '\n']);
const BACKSPACE = new Set(['\u007f', '\b']);
const CTRL_C = '\u0003';
// A paste comes in several reads (1024 bytes at most on Windows), each a few ms after the last. What follows the Enter
// is read until the input has been quiet this long, so none of it is left for the shell that reads the terminal next.
const QUIET_MS = 150;
// Input that never goes quiet (a held key) still ends the prompt.
const DRAIN_MAX_MS = 2000;
// The refusal when more than CR or LF came after the Enter that ends the value.
const MORE = 'more input came right after Enter (a paste of several lines or a key typed after it); '
  + 'enter the value alone';

/**
 * A raw-mode prompt on stderr that shows nothing: Enter ends it, Backspace removes the last character, Ctrl-C gives
 * null. Input after the Enter or Ctrl-C is read and dropped until it is quiet for 150 ms (2 s at most); any character
 * but CR or LF after the Enter (a paste of several lines, or a key typed in that time) is refused. The terminal is
 * back in its normal mode, with a newline on stderr, once it settles.
 * @param {NodeJS.ReadStream} input a terminal
 * @param {string} prompt
 * @returns {Promise<string | null>}
 */
export function promptHidden(input, prompt) {
  // Node's stream debug log prints each chunk read from the terminal, the typed value with it.
  if (process.env.NODE_DEBUG) {
    const why = "NODE_DEBUG is set: unset it and run again, since Node's debug output prints what is typed";
    return Promise.reject(new SetupError(why));
  }
  return new Promise((resolve, reject) => {
    const chars = [];
    let last = null; // the Enter or Ctrl-C that ended the value, once read
    let more = false; // a character other than CR or LF read after that Enter
    let deadline = 0;
    let timer;
    const settle = (finish) => {
      clearTimeout(timer);
      input.off('data', onData).off('end', onEnd).off('error', onError);
      // Raw mode is left only once the read has stopped: on Windows, leaving it while a read runs restarts that read
      // with the console's echo back on. pause() stops process.stdin's read one tick later, before the immediate.
      input.pause();
      setImmediate(() => {
        input.setRawMode(false);
        process.stderr.write('\n');
        finish();
      });
    };
    const drained = () => {
      const value = last === CTRL_C ? null : chars.join('');
      chars.length = 0;
      if (more) settle(() => reject(new SetupError(MORE)));
      else settle(() => resolve(value));
    };
    const onData = (text) => {
      for (const ch of text) {
        if (last !== null) more ||= last !== CTRL_C && !ENTER.has(ch);
        else if (ENTER.has(ch) || ch === CTRL_C) {
          last = ch;
          deadline = Date.now() + DRAIN_MAX_MS;
        }
        else if (BACKSPACE.has(ch)) chars.pop();
        else chars.push(ch);
      }
      if (last === null) return;
      clearTimeout(timer);
      // Past the 2 s, input that keeps coming (one chunk on every turn of the event loop) does not hold the prompt.
      const left = deadline - Date.now();
      if (left <= 0) drained();
      else timer = setTimeout(drained, Math.min(QUIET_MS, left));
    };
    // A value cut short would be used as if whole; one that ends during the drain is refused too.
    const ended = () => (ENTER.has(last) ? 'the input ended right after Enter' : 'the input ended before Enter');
    const onEnd = () => settle(() => reject(new SetupError(ended())));
    const onError = (err) => settle(() => reject(err));
    process.stderr.write(prompt);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.on('data', onData).on('end', onEnd).on('error', onError);
    input.resume();
  });
}

// rg from a trusted PATH entry, else Claude Code's own binary started as rg.
/** @returns {Resolved | null} */
export function findRg(env = process.env) {
  const onPath = resolveCommand('rg', { env, trusted: true });
  if (onPath !== null) return onPath;
  const file = envValue(env, 'CLAUDE_CODE_EXECPATH');
  if (file && path.isAbsolute(file) && isFile(file) && (isWin || isExecutable(file))) {
    return { kind: 'direct', file, argv0: 'rg' };
  }
  return null;
}
