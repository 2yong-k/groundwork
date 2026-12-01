// node "<skill-dir>/tools/open.mjs" <file>: prints the file:// URL,
// then opens the file with the platform's program: darwin open; WSL wslview, else explorer.exe with the wslpath -w
// form; linux with a display xdg-open; win32 explorer.exe (its exit code is ignored: it returns 1 on success).
// Prints 'opened: <how>' or 'opened: no (no browser here)'. Only a web page is opened: the openers hand any other file
// to its default program (a .command, .bat or .desktop file runs). Openers run through proc.mjs start with stdio
// ignored, never capture: a browser an opener starts would hold a piped stdout and hang the wait.
import { statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canon, capture, exitCodeOf, resolveCommand, SetupError, slash, start } from '../../templates/gates/lib/proc.mjs';
import { hostOf } from './env.mjs';

const USAGE = 'usage: node "<skill-dir>/tools/open.mjs" <file>';
const NO_BROWSER = 'opened: no (no browser here)';
const WAIT_MS = 10000;
const WSLPATH_TIMEOUT = 10000;
const WEB_PAGE = /\.html?$/i;

// The file URL of abs. On WSL with a distro name, the wsl.localhost form Windows programs can follow; the host and
// the path prefix go through the URL setters, never string concatenation.
function urlOf(abs, { wsl }, env) {
  const url = pathToFileURL(abs);
  const distro = env.WSL_DISTRO_NAME;
  if (wsl && typeof distro === 'string' && distro !== '') {
    url.host = 'wsl.localhost';
    url.pathname = `/${distro}${url.pathname}`;
  }
  return url.href;
}

const hasValue = (env, name) => typeof env[name] === 'string' && env[name] !== '';

/** The URL and the opener steps to try in order for abs on host. found(name) tells whether a program is on PATH.
 *  @param {string} abs  @param {{platform: string, wsl: boolean}} host
 *  @param {{env: NodeJS.ProcessEnv, found: (name: string) => boolean}} o
 *  @returns {{url: string, steps: {how: string, program: string, args: string[], ignoreExit?: true, wslpath?: true}[]}} */
export function openPlan(abs, host, { env, found }) {
  const url = urlOf(abs, host, env);
  const step = (how, extra = {}) => ({ how, program: how, args: [abs], ...extra });
  if (host.platform === 'darwin') return { url, steps: [step('open')] };
  if (host.platform === 'win32') return { url, steps: [step('explorer.exe', { ignoreExit: true })] };
  if (host.wsl) {
    return { url, steps: [found('wslview') ? step('wslview') : step('explorer.exe', { wslpath: true, ignoreExit: true })] };
  }
  const display = hasValue(env, 'DISPLAY') || hasValue(env, 'WAYLAND_DISPLAY');
  return { url, steps: display ? [step('xdg-open')] : [] };
}

// The child's exit code, or null when it is still running after WAIT_MS (a launcher that stays in the foreground).
// A spawn error rejects.
function exitOrWait(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.unref();
      resolve(null);
    }, WAIT_MS);
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve(exitCodeOf(code, signal));
    });
  });
}

// The Windows form of abs for explorer.exe, from wslpath -w; null when wslpath fails or prints nothing.
function windowsPathOf(abs, env) {
  const r = capture('wslpath', ['-w', abs], { env, timeout: WSLPATH_TIMEOUT });
  const text = r.stdout.toString('utf8').trim();
  return r.status === 0 && text !== '' ? text : null;
}

// Whether the step opened the file. Anything that stops the step from running (not found, a refused program, a
// failed wslpath, a throw or an error event from start) is false, so the next step gets its turn.
async function tryStep(step, env) {
  let resolved;
  let arg;
  try {
    arg = step.wslpath === true ? windowsPathOf(step.args[0], env) : step.args[0];
    resolved = arg === null ? null : resolveCommand(step.program, { env });
  } catch (err) {
    if (err instanceof SetupError) return false;
    throw err;
  }
  if (resolved === null) return false;
  try {
    const code = await exitOrWait(start(resolved, [arg], { env, stdio: 'ignore' }));
    return code === null || code === 0 || step.ignoreExit === true;
  } catch {
    return false;
  }
}

/** @param {string[]} argv  @returns {Promise<number>} 0 opened, 1 not opened, 2 usage, no such file or not a web page */
export async function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const abs = path.resolve(argv[0]);
  let isFile = false;
  try {
    isFile = statSync(abs).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) throw new SetupError(`no such file ${slash(argv[0])}`);
  // The name and, through any link, the file itself: a page.html link to a .command file is no page.
  if (!WEB_PAGE.test(abs) || !WEB_PAGE.test(canon(abs))) throw new SetupError(`${slash(argv[0])} is not a web page`);
  const env = process.env;
  const { url, steps } = openPlan(abs, hostOf({ env }), { env, found: (name) => resolveCommand(name, { env }) !== null });
  const out = [`url: ${url}`];
  let how = null;
  for (const step of steps) {
    if (await tryStep(step, env)) {
      how = step.how;
      break;
    }
  }
  out.push(how === null ? NO_BROWSER : `opened: ${how}`);
  process.stdout.write(`${out.join('\n')}\n`);
  return how === null ? 1 : 0;
}
