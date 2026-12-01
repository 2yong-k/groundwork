// Host and tool facts for state.mjs: the platform, WSL, distro, root and
// the package managers found by PATH lookup (never spawned); each tool's state against manifest.json's floors, where
// a missing, refused or hung tool is a fact ('missing'), never an error; and the one install-hint table. The
// migration reads the same facts. Node stdlib, the gates' proc.mjs and text.mjs and ./files.mjs only; importing it
// runs nothing and prints nothing.
import { lstatSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, resolveCommand, SetupError, slash } from '../../templates/gates/lib/proc.mjs';
import { lines } from '../../templates/gates/lib/text.mjs';
import { readText } from './files.mjs';

/** @typedef {{id: string, version: string, like: string[]}} Distro */
/** @typedef {{platform: string, wsl: boolean, distro: Distro | null, pms: string[], root: boolean}} Host */
/** @typedef {{tool: 'node'|'git'|'git-identity'|'rg'|'gitleaks', state: 'ok'|'missing'|'old'|'no-pcre2'|'windows-binary',
 *    version: string | null, need: string | null, path: string | null}} ToolState */

const isWin = process.platform === 'win32';
const MANIFEST = fileURLToPath(new URL('../../templates/gates/manifest.json', import.meta.url));
const PROBE_TIMEOUT = 10000;

// Package managers in table order: the label, then the name looked up on PATH.
const PMS = [
  ['brew', 'brew'], ['apt', 'apt-get'], ['dnf', 'dnf'], ['apk', 'apk'],
  ['winget', 'winget'], ['scoop', 'scoop'], ['choco', 'choco'],
];
const WIN_PMS = ['winget', 'scoop', 'choco'];
// The package family of an os-release ID or ID_LIKE word.
const FAMILIES = new Map([
  ['debian', 'apt'], ['ubuntu', 'apt'], ['fedora', 'dnf'], ['rhel', 'dnf'], ['centos', 'dnf'], ['alpine', 'apk'],
]);

// NONE: no usable package, so the download line alone. BREW: none usable either, but brew's line when brew is on PATH.
const NONE = null;
const BREW = 'brew when on PATH';
// Ids and distro versions as read on 2026-11-22.
const HINTS = {
  node: {
    brew: 'brew install node', apt: NONE, dnf: 'sudo dnf install nodejs22', apk: 'apk add nodejs',
    winget: 'winget install OpenJS.NodeJS.LTS', scoop: 'scoop install nodejs-lts', choco: 'choco install nodejs-lts',
    download: 'https://nodejs.org/en/download',
  },
  git: {
    brew: 'brew install git', apt: 'sudo apt install git', dnf: 'sudo dnf install git', apk: 'apk add git',
    winget: 'winget install Git.Git', scoop: 'scoop install git', choco: 'choco install git',
    download: 'https://git-scm.com/downloads',
  },
  gitleaks: {
    brew: 'brew install gitleaks', apt: BREW, dnf: 'sudo dnf install gitleaks', apk: NONE,
    winget: 'winget install Gitleaks.Gitleaks', scoop: 'scoop install gitleaks', choco: 'choco install gitleaks',
    download: 'https://github.com/gitleaks/gitleaks/releases',
  },
  rg: {
    brew: 'brew install ripgrep', apt: 'sudo apt install ripgrep', dnf: 'sudo dnf install ripgrep', apk: 'apk add ripgrep',
    winget: 'winget install BurntSushi.ripgrep.MSVC', scoop: 'scoop install ripgrep', choco: 'choco install ripgrep',
    download: 'https://github.com/BurntSushi/ripgrep#installation',
  },
};
const IDENTITY_HINTS = ['git config --global user.name "<name>"', 'git config --global user.email "<mail>"'];
const RESTART = 'then open a new terminal and restart Claude Code';

// The argv that prints each spawned tool's version.
const VERSION_ARGS = { git: ['--version'], rg: ['--version'], gitleaks: ['version'] };

/** ID, VERSION_ID and the ID_LIKE words of an os-release file; ID defaults to linux as os-release(5) says, the
 *  version to 'unknown'.
 *  @param {string} text  @returns {Distro} */
export function parseOsRelease(text) {
  const fields = new Map();
  for (const line of lines(text)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m !== null) fields.set(m[1], m[2].replace(/^(["'])(.*)\1$/, '$2'));
  }
  const words = (fields.get('ID_LIKE') ?? '').split(/[ \t]+/).filter((w) => w !== '');
  return { id: fields.get('ID') || 'linux', version: fields.get('VERSION_ID') || 'unknown', like: words };
}

function distroOf() {
  let text;
  try {
    text = readFileSync('/etc/os-release', 'utf8');
  } catch {
    return null;
  }
  return parseOsRelease(text);
}

// win32: an absolute PATH entry holding <name>.exe that lstat sees. A WindowsApps app-execution alias (winget) may
// not stat, so the resolver's file test passes it by.
function aliasOnPath(name, env) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const value = key === undefined ? '' : env[key] ?? '';
  const entries = value.split(path.delimiter).filter((e) => e !== '' && path.isAbsolute(e));
  return entries.some((entry) => {
    try {
      lstatSync(path.join(entry, `${name}.exe`));
      return true;
    } catch {
      return false;
    }
  });
}

/** @param {{env?: NodeJS.ProcessEnv}} [o]  @returns {Host} */
export function hostOf({ env = process.env } = {}) {
  const { platform } = process;
  const linux = platform === 'linux';
  const distroName = env.WSL_DISTRO_NAME;
  const wsl = linux && ((typeof distroName === 'string' && distroName !== '') || /microsoft/i.test(os.release()));
  const found = (name) => resolveCommand(name, { env }) !== null || (isWin && aliasOnPath(name, env));
  return {
    platform,
    wsl,
    distro: linux ? distroOf() : null,
    pms: PMS.filter(([, name]) => found(name)).map(([label]) => label),
    root: typeof process.getuid === 'function' && process.getuid() === 0,
  };
}

/** Whether a tool resolved at file is the Windows one seen from WSL.
 *  @param {string} file  @param {{wsl: boolean}} host  @returns {boolean} */
export function isWindowsBinary(file, { wsl }) {
  return wsl && file.startsWith('/mnt/');
}

let floors;
// manifest.json's floor for tool: a version ('2.25.0') or a feature ('pcre2'); undefined for git-identity.
function floorOf(tool) {
  floors ??= JSON.parse(readText(MANIFEST).text).floors;
  return Object.hasOwn(floors, tool) ? floors[tool] : undefined;
}

const VERSION = /(\d+)\.(\d+)\.(\d+)/;
const partsOf = (version) => VERSION.exec(version).slice(1).map(Number);

// What a state line names as needed: a version floor's major.minor, or the feature.
function needOf(floor) {
  if (floor === undefined) return null;
  return VERSION.test(floor) ? partsOf(floor).slice(0, 2).join('.') : floor;
}

function atLeast(version, floor) {
  const have = partsOf(version);
  const want = partsOf(floor);
  const at = have.findIndex((n, i) => n !== want[i]);
  return at === -1 || have[at] > want[at];
}

// git config key in cwd set to a non-blank value.
function configSet(key, env, cwd) {
  const r = capture('git', ['config', key], { env, cwd, trusted: true, timeout: PROBE_TIMEOUT });
  return r.status === 0 && r.stdout.toString('utf8').trim() !== '';
}

// The variables that point git at another repository than cwd's (an outer git's hook or rebase --exec exports them).
const REPO_VARS = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']);
const withoutRepoVars = (env) => Object.fromEntries(Object.entries(env)
  .filter(([name]) => !REPO_VARS.has(isWin ? name.toUpperCase() : name)));

// ok when user.name and user.email both print a value in cwd, read only through a git that is git's own ok or old
// state (a missing git has nothing to ask; a Windows git seen from WSL is never run).
function identityState(git, env, cwd, base) {
  if (git.state !== 'ok' && git.state !== 'old') return base;
  const clean = withoutRepoVars(env);
  return configSet('user.name', clean, cwd) && configSet('user.email', clean, cwd) ? { ...base, state: 'ok' } : base;
}

function spawnedState(tool, host, env, cwd, base) {
  const resolved = resolveCommand(tool, { env, cwd, trusted: true });
  if (resolved === null) return base;
  const at = { ...base, path: resolved.file };
  // Never spawned: its version would describe the Windows side.
  if (isWindowsBinary(resolved.file, host)) return { ...at, state: 'windows-binary' };
  const probe = (args) => capture(tool, args, { env, cwd, trusted: true, timeout: PROBE_TIMEOUT });
  const asked = probe(VERSION_ARGS[tool]);
  const m = VERSION.exec(asked.stdout.toString('utf8'));
  // No version and a failed exit: a launcher that runs no tool (macOS's /usr/bin/git before the Command Line Tools
  // prints a note on stderr and exits 1) is missing, as on a PC without it. A tool that runs and prints an odd
  // version is old.
  if (m === null && asked.status !== 0) return base;
  const version = m === null ? 'unknown' : m[0];
  const floor = floorOf(tool);
  if (floor === 'pcre2') return { ...at, version, state: probe(['--pcre2-version']).status === 0 ? 'ok' : 'no-pcre2' };
  return { ...at, version, state: m !== null && atLeast(version, floor) ? 'ok' : 'old' };
}

/** The tool's state on this host. git, rg and gitleaks resolve through the trusted lookup; each probe has a 10 s
 *  timeout, and a SetupError (not found, timed out, not startable) means missing, as does a version probe that exits
 *  non-zero and prints no version (a launcher stub). git-identity is ok when
 *  git config user.name and user.email both print a value in cwd, under env with GIT_DIR, GIT_WORK_TREE,
 *  GIT_INDEX_FILE and GIT_COMMON_DIR removed; it is asked only when git's state (o.git, else probed here) is ok or
 *  old, so it is missing without a spawn when git is missing or a windows-binary.
 *  @param {ToolState['tool']} tool  @param {Host} host
 *  @param {{env?: NodeJS.ProcessEnv, cwd?: string, git?: ToolState}} [o]  @returns {ToolState} */
export function probeTool(tool, host, { env = process.env, cwd = process.cwd(), git } = {}) {
  const base = { tool, state: 'missing', version: null, need: needOf(floorOf(tool)), path: null };
  if (tool === 'node') return { ...base, state: 'ok', version: process.versions.node, path: process.execPath };
  try {
    if (tool === 'git-identity') return identityState(git ?? probeTool('git', host, { env, cwd }), env, cwd, base);
    if (!Object.hasOwn(VERSION_ARGS, tool)) throw new TypeError(`probeTool: unknown tool ${tool}`);
    return spawnedState(tool, host, env, cwd, base);
  } catch (err) {
    if (err instanceof SetupError) return base;
    throw err;
  }
}

// The table's package line for this host, or null.
function commandOf(row, host) {
  const has = (pm) => host.pms.includes(pm);
  if (host.platform === 'darwin') return has('brew') ? row.brew : `install Homebrew from https://brew.sh, then ${row.brew}`;
  if (host.platform === 'win32') {
    const pm = WIN_PMS.find(has);
    return pm === undefined ? null : row[pm];
  }
  const words = host.distro === null ? [] : [host.distro.id, ...host.distro.like];
  const family = words.map((w) => FAMILIES.get(w)).find((f) => f !== undefined);
  const cell = family === undefined ? BREW : row[family];
  if (cell === BREW) return has('brew') ? row.brew : null;
  return cell;
}

/** The install lines for tool on host, without the 'install: <tool>: ' prefix: a package line when
 *  one fits, the download URL, and on win32 the restart line; git-identity's two git config lines.
 *  @param {ToolState['tool']} tool  @param {Host} host  @returns {string[]} */
export function hintLines(tool, host) {
  if (tool === 'git-identity') return [...IDENTITY_HINTS];
  if (!Object.hasOwn(HINTS, tool)) throw new TypeError(`hintLines: no hints for ${tool}`);
  const row = HINTS[tool];
  const command = commandOf(row, host);
  const out = command === null ? [] : [host.root ? command.replace(/^sudo /, '') : command];
  out.push(`download: ${row.download}`);
  if (host.platform === 'win32') out.push(RESTART);
  return out;
}

function stateWords(s) {
  switch (s.state) {
    case 'ok': return ['ok', s.version, s.need === 'pcre2' ? 'pcre2' : null].filter((w) => w !== null).join(' ');
    case 'old': return `old ${s.version} (need ${s.need})`;
    case 'no-pcre2': return `no-pcre2 ${s.version}`;
    case 'missing': return 'missing';
    case 'windows-binary': return `windows-binary ${slash(s.path)}`;
    default: throw new TypeError(`toolLines: unknown state ${s.state}`);
  }
}

/** state.mjs's 'tool:' lines, each not-ok one followed by its 'install: <tool>: <hint>' lines.
 *  @param {ToolState[]} states  @param {Host} host  @returns {string[]} */
export function toolLines(states, host) {
  return states.flatMap((s) => {
    const line = `tool: ${s.tool} ${stateWords(s)}`;
    return s.state === 'ok' ? [line] : [line, ...hintLines(s.tool, host).map((hint) => `install: ${s.tool}: ${hint}`)];
  });
}

// Python's launchers in the order a developer tries them: the Unix name, the bare name, the Windows launcher.
const PYTHON_CANDIDATES = [['python3'], ['python'], ['py', '-3']];

/** The argv of the first Python 3 on PATH, or null. A candidate counts when `<argv> --version` exits 0 and prints
 *  'Python 3.' (stdout or stderr, as 3.3 and older printed to stderr): the Windows Store stub for python3 exits
 *  non-zero with a hint, and a Python 2 prints 'Python 2.'. Untrusted lookup, since the batch route serves
 *  pyenv-win and .cmd shims; a candidate that is missing, times out (10 s) or cannot start is skipped.
 *  @param {{env?: NodeJS.ProcessEnv, cwd?: string}} [o]  @returns {string[] | null} */
export function probePython({ env = process.env, cwd = process.cwd() } = {}) {
  for (const argv of PYTHON_CANDIDATES) {
    try {
      const r = capture(argv[0], [...argv.slice(1), '--version'], { env, cwd, timeout: PROBE_TIMEOUT });
      if (r.status === 0 && `${r.stdout.toString('utf8')}${r.stderr.toString('utf8')}`.trimStart().startsWith('Python 3.')) return argv;
    } catch (err) {
      if (!(err instanceof SetupError)) throw err;
    }
  }
  return null;
}
