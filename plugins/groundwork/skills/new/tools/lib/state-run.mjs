// node "<skill-dir>/tools/state.mjs" [overlay | preflight | leftovers [--in <dir>] | twins [--in <dir>] |
// handoff [--in <dir>]]: stage 0's facts, read-only, in the order floor, guard, env and tool
// lines, mode body. Every mode but the checks (leftovers, twins, handoff) starts with the first block: guard, worktree,
// plugin, env, tool and install lines, hooks; preflight prints that block without plugin and hooks. A guard stop is a
// fact (exit 0): it prints the first block and nothing after it. A missing tool is a fact with its install lines; a git
// that refuses the repository it found is exit 2. The checks print only their own lines and exit 1 when they find
// any; a guard stop on the folder they would read is exit 2 there. Output is written once, after every fact is known.
import { isUtf8 } from 'node:buffer';
import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decoded, git, gitEnv, insideGit } from '../../templates/gates/hooks.mjs';
import { canon, capture, resolveCommand, samePath, SetupError, slash } from '../../templates/gates/lib/proc.mjs';
import { hostOf, probePython, probeTool, toolLines } from './env.mjs';
import { gitTop, readText } from './files.mjs';
import { legacyLines } from './legacy.mjs';
import { missingTwins } from './rewrite.mjs';
import { defaultLines, guardOf, leftoverLines, overlayLines } from './scan.mjs';

const USAGE = 'usage: node "<skill-dir>/tools/state.mjs" [overlay | preflight | leftovers [--in <dir>] | twins [--in <dir>] | handoff [--in <dir>]]';
const PLUGIN_JSON = fileURLToPath(new URL('../../../../.claude-plugin/plugin.json', import.meta.url));
const TOOLS = ['node', 'git', 'git-identity', 'rg', 'gitleaks'];

/** The env the git facts run under, as a function made once and called only for a repository found: hooks.mjs gitEnv
 *  (an outer git's GIT_DIR and the like removed, as gitTopOf judges), or null when git is not found or is a Windows
 *  git seen from WSL, which is never run. A folder with no .git spawns no git for it, so a broken global
 *  config cannot stop the run there. Any other state of a git found keeps the facts: a git that
 *  refuses the repository is exit 2. Fact spawns carry no timeout: they are not probes.
 *  @param {string} cwd  @param {import('./env.mjs').ToolState} gitState  @returns {() => NodeJS.ProcessEnv | null} */
export function factEnvOf(cwd, gitState) {
  if (resolveCommand('git', { trusted: true }) === null || gitState.state === 'windows-binary') return () => null;
  let env;
  return () => {
    env ??= gitEnv(cwd);
    return env;
  };
}

// 'main', 'linked <main checkout>', or 'none' with no git or outside a work tree (inside a .git folder, a bare
// repository). env is null with no git or no .git at or above cwd. Only the .git walk says there is no git, and a git
// that refuses the repository it found throws; git's exit 128 to the work-tree question is either, so gitTop
// judges it.
function worktreeOf(cwd, env) {
  if (env === null) return 'none';
  const inWorkTree = git(cwd, env, ['rev-parse', '--is-inside-work-tree'], [0, 128]);
  if (inWorkTree.status === 0 && decoded(inWorkTree.stdout) === 'false') return 'none';
  if (gitTop(cwd) === null) return 'none';
  const dirOf = (flag) => path.resolve(cwd, decoded(git(cwd, env, ['rev-parse', flag]).stdout));
  const gitDir = dirOf('--git-dir');
  const common = dirOf('--git-common-dir');
  return samePath(gitDir, common) ? 'main' : `linked ${slash(canon(path.dirname(common)))}`;
}

function pluginVersion() {
  try {
    const { version } = JSON.parse(readText(PLUGIN_JSON).text);
    return typeof version === 'string' && version !== '' ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function envLine(host) {
  const distro = host.distro === null ? 'none' : `${host.distro.id}-${host.distro.version}`;
  const pms = host.pms.length === 0 ? 'none' : host.pms.join(',');
  return `env: os=${host.platform} wsl=${host.wsl ? 'yes' : 'no'} distro=${distro} pm=${pms}`;
}

// Any non-zero exit, no git or no repository at or above cwd (env null) is unset.
function hooksPathOf(cwd, env) {
  if (env === null) return 'unset';
  const r = capture('git', ['-C', cwd, 'config', '--get', 'core.hooksPath'], { env, trusted: true });
  return r.status === 0 ? decoded(r.stdout) : 'unset';
}

// Each tool's state in TOOLS order, git's as probed first. git-identity is asked only through a git whose own state
// allows it, under the repository's env when cwd is in one (else probeTool drops the variables naming another
// repository).
function toolStates(host, cwd, gitState, repoEnv) {
  return TOOLS.map((tool) => {
    if (tool === 'git') return gitState;
    if (tool !== 'git-identity') return probeTool(tool, host, { cwd });
    return probeTool(tool, host, { cwd, git: gitState, ...(repoEnv === null ? {} : { env: repoEnv }) });
  });
}

// The first block every mode but leftovers and twins prints; preflight leaves out plugin and hooks.
// Returns its lines and the facts the mode body needs. git's probe comes first, so a Windows git seen from WSL runs no
// fact; then hooks.mjs's .git walk: with no .git at or above cwd, worktree is none and hooks unset without a git spawn.
function firstBlock(mode, cwd) {
  const host = hostOf();
  const guard = guardOf(canon(cwd), { host, home: os.homedir() });
  const gitState = probeTool('git', host, { cwd });
  const envOf = factEnvOf(cwd, gitState);
  const repoEnv = insideGit(cwd) ? envOf() : null;
  const worktree = worktreeOf(cwd, repoEnv);
  const full = mode !== 'preflight';
  const lines = [
    `guard: ${guard}`,
    `worktree: ${worktree}`,
    ...(full ? [`plugin: groundwork@${pluginVersion()}`] : []),
    envLine(host),
    ...toolLines(toolStates(host, cwd, gitState, repoEnv), host),
    ...(full ? [`hooks: core.hooksPath=${hooksPathOf(cwd, repoEnv)}`] : []),
  ];
  return { lines, guard, worktree, envOf };
}

const MODES = ['overlay', 'preflight', 'leftovers', 'twins', 'handoff'];
const CHECK_MODES = ['leftovers', 'twins', 'handoff'];

// {mode, dir}: a mode word alone ('default' for none), or a check mode with one --in <dir> right after it (dir as
// given, else null); null for a usage error.
function argsOf(argv) {
  if (argv.length === 0) return { mode: 'default', dir: null };
  const [mode, ...rest] = argv;
  if (!MODES.includes(mode)) return null;
  if (rest.length === 0) return { mode, dir: null };
  if (CHECK_MODES.includes(mode) && rest.length === 2 && rest[0] === '--in') return { mode, dir: rest[1] };
  return null;
}

// The git top whose legacy copies the default mode lists: the top of cwd's work tree, or null outside one. A folder
// below that top holding neither CLAUDE.md nor CONTEXT.md (a new folder under a home-folder git) gets null, so the
// outer git's files are never walked.
function legacyRoot(cwd, first) {
  const top = first.worktree === 'none' ? null : gitTop(cwd);
  if (top === null || samePath(top, cwd)) return top;
  return ['CLAUDE.md', 'CONTEXT.md'].some((name) => existsSync(path.join(cwd, name))) ? top : null;
}

// The mode's facts after the first block. The default mode starts with the legacy lines of the project whose work
// tree holds cwd.
function bodyOf(mode, cwd, first) {
  if (first.guard.startsWith('stop')) return [];
  if (mode === 'default') return [...legacyLines(legacyRoot(cwd, first), first.envOf), ...defaultLines(cwd, first)];
  if (mode === 'overlay') return [...overlayLines(cwd, first), `python: ${probePython({ cwd })?.join(' ') ?? 'none'}`];
  return [];
}

// ---- leftovers, twins and handoff: one check each of the folder they read (twins its git top, leftovers its git top
// or itself, handoff itself)

const SETTINGS = '.claude/settings.json';
const ABSENT = new Set(['ENOENT', 'ENOTDIR']);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// The folder --in names, resolved against the cwd; the cwd without --in.
function targetOf(dir) {
  if (dir === null) return process.cwd();
  const target = path.resolve(dir);
  let folder;
  try {
    folder = statSync(target).isDirectory();
  } catch (err) {
    if (!ABSENT.has(err?.code)) throw err;
    folder = false;
  }
  if (!folder) throw new SetupError(`no such folder ${slash(dir)}`);
  return target;
}

// base itself, once the guard on it is not a stop: a home folder or a drive root is never read.
function guarded(base) {
  const guard = guardOf(canon(base), { host: hostOf(), home: os.homedir() });
  if (guard.startsWith('stop')) throw new SetupError(`${guard} (run it in the project folder)`);
  return base;
}

// The settings object of top: UTF-8 (anything else is refused), BOM and CRLF tolerated, permissions an object when
// present (the deny and ask lists are missingTwins's to check).
function settingsOf(top) {
  const file = path.join(top, SETTINGS);
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    if (ABSENT.has(err?.code)) throw new SetupError(`no ${SETTINGS} at the git top level`);
    throw err;
  }
  if (!isUtf8(bytes)) throw new SetupError(`${SETTINGS} is not UTF-8; save it as UTF-8`);
  const { text } = readText(file);
  let settings;
  try {
    settings = JSON.parse(text);
  } catch (err) {
    throw new SetupError(`${SETTINGS} is not valid JSON: ${err.message}`);
  }
  if (!isObject(settings)) throw new SetupError(`${SETTINGS} is not a JSON object`);
  const { permissions } = settings;
  if (permissions !== undefined && !isObject(permissions)) throw new SetupError(`${SETTINGS} permissions is not an object`);
  return settings;
}

// Each check's lines and the number of things it found.
function twinsCheck(target) {
  const top = gitTop(target);
  if (top === null) throw new SetupError('not inside a git work tree');
  const settings = settingsOf(guarded(top));
  let missing;
  try {
    missing = missingTwins(settings);
  } catch (err) {
    // A deny or ask that is not a list: missingTwins's own check, reported as the settings file's fault.
    if (err instanceof TypeError) throw new SetupError(`${SETTINGS} ${err.message}`);
    throw err;
  }
  const lines = missing.map(({ list, rule, twin }) => `twin-missing: ${list} ${rule} -> ${twin}`);
  return { found: missing.length, lines: [...lines, `twins: ${missing.length} missing`] };
}

function leftoversCheck(target) {
  const found = leftoverLines(guarded(gitTop(target) ?? target));
  return { found: found.length, lines: [...found, `leftovers: ${found.length}`] };
}

const HANDOFF = 'docs/plans/handoff.md';
// templates/gates/check-docs.mjs HANDOFF_MAX: the docs gate fails a larger handoff.
const HANDOFF_MAX = 10240;
// The IDs the carry-over check keeps: a [short name] of two or more characters that is not a link's text, #N,
// ADR NNNN, and capitals with an optional hyphen before digits, then any -digits parts and one small letter (A6,
// M1-1, BUG-12, PAY-3a). ASCII word edges, so Hangul right next to an ID does not hide it.
const HANDOFF_ID = /\[[^\[\]\n]{2,}\](?!\()|#[0-9]+\b|\bADR [0-9]{4}\b|\b[A-Z]+-?[0-9]+(?:-[0-9]+)*[a-z]?\b/g;

// A range of one prefix, which stands for each ID in it: C26~C30, C26~30, J5–J19, AQ-1..AQ-3, ADR NNNN~NNNN,
// M1-1~M1-3, M1-1~3, and with a hyphen only when the prefix repeats (CG1-CG3, M1-1-M1-3; M1-1 stays one ID). At most
// RANGE_MAX members, numbered at the start's width (C08~C10 holds C09); an end below its start, or an end followed by
// -<digit> (B-4-1~4-3), is no range.
const HANDOFF_RANGE = /\b(ADR |[A-Z]+-?(?:[0-9]+-)*)([0-9]+)(?:(?:~|–|\.\.)\1?|-\1)([0-9]+)\b(?!-[0-9])/g;
const RANGE_MAX = 200;

function rangeMembers([, prefix, from, to]) {
  const [a, b] = [Number(from), Number(to)];
  if (b <= a || b - a >= RANGE_MAX) return [];
  return Array.from({ length: b - a + 1 }, (_, i) => prefix + String(a + i).padStart(from.length, '0'));
}

// The IDs of a handoff's text outside <!-- --> comments, each once, in the order they first appear, then the members
// of its ranges.
function idsOf(text) {
  const plain = text.replace(/<!--[\s\S]*?-->/g, ' ');
  return [...new Set([...(plain.match(HANDOFF_ID) ?? []), ...[...plain.matchAll(HANDOFF_RANGE)].flatMap(rangeMembers)])];
}

// A handoff's sections headed `## <n>.`, each from its heading to the next ## heading or the end of the text.
const sectionsOf = (n) => new RegExp(String.raw`^## ${n}\.[^\n]*(?:\n(?!## )[^\n]*)*`, 'gm');

// Whether the new text's IDs carry a committed ID: the ID itself, or for a [short name] the bare ID it brackets ([J1]
// by J1). Every ID of the new text without brackets is a bare ID or a range member, so the bracketed text is one.
const carried = (now, id) => now.has(id) || (id.startsWith('[') && now.has(id.slice(1, -1)));

// Line 2 of a handoff as a handoff-line2 line when it does not start with the first-prompt marker, which both a cut's
// line and the stage-5 template's start with; none when it does.
function lineTwoLines(text) {
  const second = (text.split('\n')[1] ?? '').replace(/\r$/, '');
  return second.startsWith('> First prompt: ') ? [] : [`handoff-line2: ${second}`];
}

// Each line of a handoff's section 4 that names .superpowers/, scratch git ignores that the next reader may not have,
// as a handoff-scratch line.
const scratchLines = (text) => (text.match(sectionsOf(4)) ?? []).flatMap((section) => section.split('\n'))
  .filter((line) => line.includes('.superpowers/')).map((line) => `handoff-scratch: ${line.replace(/\r$/, '')}`);

// The handoff in base's last commit, as git show HEAD:./docs/plans/handoff.md prints it; null with no git found, no
// .git at or above base, no commit yet or no such file in it. A git that refuses the repository is exit 2.
function committedHandoff(base) {
  if (resolveCommand('git', { trusted: true }) === null || !insideGit(base)) return null;
  const env = gitEnv(base);
  const found = git(base, env, ['rev-parse', '-q', '--verify', `HEAD:./${HANDOFF}`], [0, 1]);
  if (found.status === 1) return null;
  return git(base, env, ['cat-file', 'blob', decoded(found.stdout)]).stdout.toString('utf8');
}

// The handoff of the folder itself (never its git top): its size in bytes against the docs gate's cap, each ID of its
// committed version outside section 5 that it lacks, its line 2 when that is not the first prompt, and each section 4
// line pointing into scratch. The committed section 5 lists items closed before this cut, so a closed ID is carried
// once, by the cut that closes it.
function handoffCheck(target) {
  const base = guarded(target);
  const file = path.join(base, HANDOFF);
  let isFile;
  try {
    isFile = statSync(file).isFile();
  } catch (err) {
    if (!ABSENT.has(err?.code)) throw err;
    isFile = false;
  }
  if (!isFile) throw new SetupError(`no ${HANDOFF}`);
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  const now = new Set(idsOf(text));
  const before = committedHandoff(base);
  const missing = before === null ? [] : idsOf(before.replace(sectionsOf(5), '')).filter((id) => !carried(now, id));
  const flagged = [...missing.map((id) => `handoff-missing: ${id}`), ...lineTwoLines(text), ...scratchLines(text)];
  const over = bytes.length > HANDOFF_MAX ? 1 : 0;
  const summary = `handoff: size=${bytes.length} max=${HANDOFF_MAX} previous=${before === null ? 'none' : 'head'} missing=${missing.length}`;
  return { found: flagged.length + over, lines: [...flagged, summary] };
}

const CHECKS = { leftovers: leftoversCheck, twins: twinsCheck, handoff: handoffCheck };

/** @param {string[]} argv  @returns {Promise<number>} 0 facts (a guard stop is one); 1 leftovers or twins found, or a
 *  handoff over the cap, missing an ID its committed version holds outside section 5, with a line 2 that is not the
 *  first prompt or with a section 4 line naming .superpowers/; 2 usage, or a check unable to read what it checks */
export async function main(argv) {
  const args = argsOf(argv);
  if (args === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const { mode } = args;
  if (CHECK_MODES.includes(mode)) {
    const target = targetOf(args.dir);
    const { found, lines } = CHECKS[mode](target);
    process.stdout.write(`${lines.join('\n')}\n`);
    return found === 0 ? 0 : 1;
  }
  const cwd = process.cwd();
  const first = firstBlock(mode, cwd);
  // A guard stop is a fact that ends the output; preflight has no body.
  const body = bodyOf(mode, cwd, first);
  const lines = [...first.lines, ...body];
  process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
