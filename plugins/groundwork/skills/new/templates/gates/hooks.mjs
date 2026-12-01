// Wires this clone's git hooks: core.hooksPath=.githooks when it is unset, the exec bit on
// .githooks/pre-commit in the worktree (POSIX) and, unless --no-stage, its 100755 mode in the index. A foreign
// core.hooksPath, a missing hook, or with --no-stage a hook committed without the exec bit, is a FAIL line and exit 1.
// Outside a git repository, or in a folder below the top of one (an enclosing repo is not this project's), it is a
// note and nothing is set. check.mjs calls wireHooks({ stage: false }) before any list; stage 4, overlay and the move
// run the plain CLI, node scripts/hooks.mjs, and show its last line as the evidence.
// It also exports gitTopOf, the git-top judgement wireHooks makes, its .git walk (insideGit) and the git runner that
// judgement uses (git, gitEnv, decoded), so groundwork's plugin tools read git facts by the same rules. Node stdlib
// and ./lib/proc.mjs only; importing it runs nothing and prints nothing.
import { chmodSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, isMain, samePath, SetupError, slash } from './lib/proc.mjs';

const isWin = process.platform === 'win32';
const HOOK = '.githooks/pre-commit';
const USAGE = 'usage: node scripts/hooks.mjs [--no-stage]';

// Gone (or below a file) is not a file; any other error is a real failure.
function statOrNull(file) {
  try {
    return statSync(file);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

const isFile = (file) => statOrNull(file)?.isFile() === true;

// A .git dir, or the .git file of a linked worktree or a submodule, in dir or above it. Only this walk may say
// "not a repository": a git that refuses the repository it finds is an error, never that note. It spawns
// nothing, so a caller walks first and runs git (gitEnv included) only for a repository found.
export function insideGit(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    const entry = statOrNull(path.join(at, '.git'));
    if (entry !== null && (entry.isDirectory() || entry.isFile())) return true;
    if (path.dirname(at) === at) return false;
  }
}

// git output used as a path or a value: UTF-8, with one trailing newline (and a CR before it) dropped.
export const decoded = (bytes) => bytes.toString('utf8').replace(/\r?\n$/, '');

// git -C dir args; an exit status outside allowed is a SetupError naming git's failure line: its first
// fatal: or error: line, else its first non-empty one. A warning (the CRLF one under core.autocrlf) can come first.
export function git(dir, env, args, allowed = [0]) {
  const r = capture('git', ['-C', dir, ...args], { env, trusted: true });
  if (allowed.includes(r.status)) return r;
  const lines = r.stderr.toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
  const why = lines.find((l) => /^(fatal|error): /.test(l)) ?? lines[0];
  const tail = why === undefined ? '' : `: ${why}`;
  throw new SetupError(`git ${args.join(' ')} failed in ${slash(dir)} (exit ${r.status})${tail}`);
}

// process.env without the variables an outer git exports to hooks and rebase --exec (GIT_DIR, GIT_INDEX_FILE, ...),
// which would point every call at another repository. The list needs no repository and survives a broken repository
// config; a broken global one stops it, so callers walk for .git first (insideGit).
export function gitEnv(dir) {
  const fold = (name) => (isWin ? name.toUpperCase() : name);
  const names = decoded(git(dir, process.env, ['rev-parse', '--local-env-vars']).stdout).split('\n');
  const local = new Set(names.map((l) => fold(l.replace(/\r$/, ''))).filter((l) => l !== ''));
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !local.has(fold(name))));
}

// A file once links are followed. An entry whose stat fails for any reason (a dangling link, a link loop, no access)
// never ran as a hook, so it is not one.
function isHookFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// The hooks git ran from folder before core.hooksPath was set: every file but git init's *.sample ones.
function oldHooks(folder) {
  let names;
  try {
    names = readdirSync(folder);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  }
  return names.filter((name) => !name.endsWith('.sample') && isHookFile(path.join(folder, name))).sort();
}

// core.hooksPath: set to .githooks when unset, naming the old hooks that stop running; a value that does not resolve
// to <top>/.githooks is left alone. Returns that FAIL line, or null.
function wirePath(top, inTop, lines) {
  const configured = inTop(['config', '--type=path', '--get', 'core.hooksPath'], [0, 1]);
  if (configured.status === 1) {
    // Read before the set: once core.hooksPath is set, git answers with that folder instead.
    const folder = path.resolve(top, decoded(inTop(['rev-parse', '--git-path', 'hooks']).stdout));
    inTop(['config', 'core.hooksPath', '.githooks']);
    lines.push('hooks: set core.hooksPath=.githooks');
    // Never "copy it over": an old pre-commit copied there would replace the secret scan.
    for (const name of oldHooks(folder)) {
      lines.push(`hooks: note: ${slash(path.relative(top, folder))}/${name} no longer runs (core.hooksPath=.githooks); `
        + `to keep it, add its commands to .githooks/${name}`);
    }
    return null;
  }
  const value = decoded(configured.stdout);
  if (samePath(path.resolve(top, value), path.join(top, '.githooks'))) return null;
  return `FAIL hooks core.hooksPath is ${value}, not .githooks; run: git config core.hooksPath .githooks`;
}

// The hook's 100755 mode in the index, then the ok line. With stage the mode is staged; without it a hook committed
// with another mode is that FAIL line. Returns the FAIL line, or null.
function stageHook(stage, inTop, lines) {
  const entry = decoded(inTop(['ls-files', '-s', '--', HOOK]).stdout);
  const tracked = entry !== '';
  const executable = tracked && entry.split('\n').every((line) => line.startsWith('100755 '));
  if (!executable) {
    if (stage) {
      // git's own refusal (a symlink, say) is a SetupError.
      inTop(['update-index', ...(tracked ? [] : ['--add']), '--chmod=+x', '--', HOOK]);
      lines.push('hooks: staged .githooks/pre-commit as 100755');
    } else if (tracked) {
      return 'FAIL hooks .githooks/pre-commit is committed without the exec bit; run: node scripts/hooks.mjs';
    }
  }
  lines.push(stage || tracked
    ? 'hooks: ok (core.hooksPath=.githooks, .githooks/pre-commit 100755 in the index)'
    : 'hooks: ok (core.hooksPath=.githooks, .githooks/pre-commit not in the index yet)');
  return null;
}

// The wiring in order: the path, the hook file, its exec bit, its index mode. lines collects what each step did.
function wireSteps(top, inTop, stage, lines) {
  const fail = (line) => ({ code: 1, lines: [...lines, line] });

  const foreign = wirePath(top, inTop, lines);
  if (foreign !== null) return fail(foreign);

  const hook = path.join(top, '.githooks', 'pre-commit');
  if (!isFile(hook)) return fail('FAIL hooks .githooks/pre-commit is missing');

  if (!isWin) {
    const { mode } = statSync(hook);
    if ((mode & 0o111) !== 0o111) {
      chmodSync(hook, (mode & 0o7777) | 0o111);
      lines.push('hooks: added the exec bit to .githooks/pre-commit');
    }
  }

  const unstaged = stageHook(stage, inTop, lines);
  return unstaged === null ? { code: 0, lines } : fail(unstaged);
}

// The judgement gitTopOf returns, with the env its git calls ran under, for wireHooks' later calls.
function judgeTop(start) {
  if (!insideGit(start)) return null;
  const env = gitEnv(start);
  const shown = path.resolve(decoded(git(start, env, ['rev-parse', '--show-toplevel']).stdout));
  if (samePath(shown, start)) return { top: shown, here: true, env };
  // A top that differs from start may still be start: a git that prints /cygdrive/c/... or /c/... names a path Node
  // cannot map. git's own --show-cdup is empty exactly at the top, whatever form its paths take, and maps that top.
  const cdup = decoded(git(start, env, ['rev-parse', '--show-cdup']).stdout);
  const here = cdup === '';
  if (statOrNull(shown)?.isDirectory() !== true) return { top: path.resolve(start, cdup), here, env };
  return { top: here ? start : shown, here, env };
}

/** The one git-top judgement, shared by wireHooks and groundwork's plugin tools.
 *  @param {string} dir
 *  @returns {{top: string, here: boolean} | null}  null when no .git dir or file is in dir or above (only that walk
 *  says "no git"); otherwise the top of the repository holding dir and whether dir is that top. A git that refuses
 *  the repository it found (dubious ownership, a broken config) throws SetupError naming git's failure line. */
export function gitTopOf(dir) {
  const found = judgeTop(path.resolve(dir));
  return found === null ? null : { top: found.top, here: found.here };
}

/** @param {{stage: boolean, root?: string}} o  root defaults to the parent of the folder holding hooks.mjs
 *  @returns {{code: 0|1, lines: string[]}}  prints nothing; the CLI prints lines on stdout and sets exitCode = code.
 *  Outside a git repository, or when root is below the top of the repository holding it (a home-folder dotfiles git
 *  around a project with no .git yet, a monorepo above a package folder), it returns one note line with code 0 and
 *  sets nothing: that repository's core.hooksPath is not this project's to change. When git's top and root differ as
 *  paths, git decides (--show-cdup), so a git printing paths Node cannot map still wires at its top.
 *  An error thrown after some lines were collected carries them as err.lines; a caller prints them before its error
 *  line, since the next run finds core.hooksPath set and repeats neither the set line nor the notes. */
export function wireHooks({ stage, root = path.dirname(path.dirname(fileURLToPath(import.meta.url))) }) {
  if (typeof stage !== 'boolean') throw new TypeError('wireHooks: stage must be true or false');
  const start = path.resolve(root);
  const found = judgeTop(start);
  if (found === null) return { code: 0, lines: ['hooks: not a git repository; nothing to wire'] };
  const { top, here, env } = found;
  if (!here) {
    return { code: 0, lines: [`hooks: ${slash(start)} is not the top of the git repository at ${slash(top)}; nothing to wire`] };
  }
  const inTop = (args, allowed) => git(top, env, args, allowed);
  const lines = [];
  try {
    return wireSteps(top, inTop, stage, lines);
  } catch (err) {
    // The set stays (the clone keeps its guard); what was done reaches the user with the error.
    if (err instanceof Error && lines.length > 0) err.lines = [...lines];
    throw err;
  }
}

function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--no-stage')) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const { code, lines } = wireHooks({ stage: args.length === 0 });
    process.stdout.write(`${lines.join('\n')}\n`);
    process.exitCode = code;
  } catch (err) {
    if (Array.isArray(err?.lines)) process.stdout.write(`${err.lines.join('\n')}\n`);
    process.stderr.write(err instanceof SetupError ? `hooks: ${err.message}\n` : `${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
