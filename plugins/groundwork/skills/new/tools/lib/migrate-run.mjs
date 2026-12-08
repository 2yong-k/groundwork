// node "<skill-dir>/tools/migrate.mjs" plan | apply | undo: moves a project off the legacy scripts (the gates, the
// trunk and the hook groundwork once copied in) onto the node scripts, one git at a time. plan reads every git of the
// project and prints what the move would do in each git that moves, or the refusals that stop it before anything
// changes; it writes nothing. apply checks every git first, then in each one writes a record of every path it will
// change (the bytes on disk kept as blobs) before the first change, swaps the scripts, the entry files and the hook,
// rewrites the docs, the settings, .gitattributes and the workflows, names each call of a legacy script it leaves as
// a manual item, stages the move and writes the commit message; undo writes every recorded path back from its blob,
// deletes what apply created and resets the index and core.hooksPath. A git whose main and HEAD already hold the
// move (a teammate's clone that pulled it) gets only its local files and its hook wiring, with nothing staged; in a
// checkout that moved, the work the legacy trunk left there is refused with steps that work without it. Every git
// call runs under the one env read once the .git walk found a repository (hooks.mjs gitEnv).
// Node stdlib, the gates' proc.mjs, text.mjs, hooks.mjs, check-docs.mjs and check-run.mjs, and the tools' own lib
// files only.
import { isUtf8 } from 'node:buffer';
import {
  accessSync, chmodSync, constants as fsConstants, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync,
  rmdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOX, CLAUDE_MAX, outsideFences, stateOf, UMBRELLA_CLAUDE_MAX,
} from '../../templates/gates/check-docs.mjs';
import { decoded, git, gitEnv, insideGit } from '../../templates/gates/hooks.mjs';
import { expandList, parseLists } from '../../templates/gates/lib/check-run.mjs';
import {
  canon, capture, isZombie, resolveCommand, samePath, SetupError, slash,
} from '../../templates/gates/lib/proc.mjs';
import { byteCompare } from '../../templates/gates/lib/text.mjs';
import { hintLines, hostOf, probeTool } from './env.mjs';
import { insideTop, readText, writeText } from './files.mjs';
import {
  detect, editedUnits, hasRepoMap, headShaOf, jsonLineOf, legacyOf, legacySidesOf, liveMoveOf, loadTable, markersOf,
  MOVE_MESSAGE, MOVE_SUBJECT, moveCommitOf, moveFilesOf, oldGate, pristineCommit, readableGits, refLinesOf,
  repoMapRows, scannedFiles, scannedLines, STEMS, unitOf,
} from './legacy.mjs';
import {
  applyLineMap, chainToList, convertShellOnly, FILLS, loadDbPushPattern, loadLineMap, makefileToLists, packageToLists,
  rewriteTokens, twinOf,
} from './rewrite.mjs';

const USAGE = 'usage: node "<skill-dir>/tools/migrate.mjs" plan | apply | undo';
const MODES = ['plan', 'apply', 'undo'];
/** The subject of each git's move commit. */
export const SUBJECT = MOVE_SUBJECT;
const CHANGELOG_URL = 'https://github.com/2yong-k/groundwork/blob/main/CHANGELOG.md';
const PLAN_HEAD = 'migrate: plan (nothing has changed)';
const THEN = 'Then type /groundwork:new again.';
const MANIFEST = fileURLToPath(new URL('../../templates/gates/manifest.json', import.meta.url));
const TEMPLATES = fileURLToPath(new URL('../../templates/', import.meta.url));
const HOOK = '.githooks/pre-commit';
const HOOK_BUNDLES = new Set(['hook', 'hook-umbrella']);
const RUNBOOK = 'docs/runbooks/trunk.md';
const ROTATION = 'docs/runbooks/secret-rotation.md';
const CHECK_JSON = 'scripts/check.json';
const CHECK_TEMPLATE = 'gates/check.json';
const ATTRIBUTES = '.gitattributes';
const CLAUDE = 'CLAUDE.md';
const SETTINGS = '.claude/settings.json';
const CI_YML = '.github/workflows/ci.yml';
// Data files a bundle seeds once and the project owns afterwards: never replaced, never in the way.
const SEEDED = new Set(['scripts/banned-patterns.txt', CHECK_JSON]);
const ENTRY_FILES = ['package.json', 'Makefile'];
// Files the move rewrites whatever the reference scan found: CLAUDE.md gains the Shell and Hooks lines, a pristine
// runbook is replaced, the settings gain twins, ci.yml gains setup-node, .gitattributes its missing lines.
const ALWAYS = [CLAUDE, RUNBOOK, SETTINGS, CI_YML, ATTRIBUTES];
// The typed gate commands of each entry file, by the list each one runs.
const GATE_KEYS = {
  'package.json': { check: ['pnpm check', 'pnpm run check', 'npm run check'], verify: ['pnpm verify', 'pnpm run verify'],
    e2e: ['pnpm e2e', 'pnpm run e2e'] },
  Makefile: { check: ['make check'], verify: ['make verify'], install: ['make install'] },
};
// The node command that runs a list of scripts/check.json.
const listCommand = (list) => (list === 'check' ? FILLS.cmd_check : `${FILLS.cmd_check} ${list}`);
// Every typed gate command of an entry file with its node form: the gates of a repo the node gate already runs.
const TYPED_GATES = Object.fromEntries(Object.values(GATE_KEYS)
  .flatMap((lists) => Object.entries(lists).flatMap(([list, keys]) => keys.map((key) => [key, listCommand(list)]))));
const CHECK_MJS = 'scripts/check.mjs';
// The convention lines a moved CLAUDE.md gains, by the prefix each one starts with.
const CONVENTIONS = ['- Shell:', '- Hooks:'];
const SLOT = /\{\{([A-Za-z0-9_]+)\}\}/g;
const GET_CONTENT = 'PowerShell(Get-Content *.env.production*)';
const SETUP_NODE = /^( *)- uses: actions\/setup-node@/;
const USES_SETUP_NODE = /^[ \t]*(?:-[ \t]+)?uses:[ \t]*["']?actions\/setup-node@/;
const RUN_STEP = /^( *)-[ \t]+run:/;
const RUN_KEY = /^([ \t]*(?:-[ \t]+)?)run:(?:[ \t]+(.*))?$/;
const SETUP_JOBS = ['check', 'e2e'];
// A manual item: the path it is about, then a quoted name (a script, a list or a target) or a line number.
const ITEM = /^(.+?)(?: "([^"]*)")?(?::([0-9]+))?: /;
const LISTS = new Set(['check', 'verify', 'e2e', 'install']);
const FOREIGN = 'foreign (not a copy from groundwork 1.0.0 or earlier)';
const USER_SCRIPT = 'a script groundwork did not write; its step runs it as it is';
const UI_FIXES = "1.1.0's BOM and isMain fixes not applied (A1#18, A1#19)";
const SAME_FILE = 'edited; 1.1.0 ships the same file, so the edit stays';
// How the commit message names each file left alone.
const LEFT = new Map([
  [USER_SCRIPT, 'a list step runs it as it is'],
  [FOREIGN, 'not a copy from groundwork 1.0.0 or earlier'],
]);
const NOT_UTF8 = 'not UTF-8; save it as UTF-8 and run again';
const NOT_A_JSON_OBJECT = 'not a JSON object; fix it and run again';
const LINK = 'put the file itself there, then run the move again';
const IN_THE_WAY = 'move or rename it first';
const NONE = 'commit: none (no legacy file is committed here)';
// The commit line of a git whose main already holds the move: only its local files and its wiring change.
const LOCAL_ONLY = 'commit: none (local only)';
const TIDY = 'bash scripts/trunk.sh tidy';
const NODE_TRUNK = 'node scripts/trunk.mjs';
// The worktree of the commit before the move sits beside the root folder, named after it with this suffix.
const PRE_MOVE = '-pre-move';
// The entries of an umbrella side's folder that the legacy trunk made as links to the root's own.
const SIDE_LINKS = ['docs', 'CONTEXT.md'];
// A side the legacy trunk opened, in a checkout that moved: the end of its refusal's first line, and its steps in
// words for a name or a repo folder no quoting makes safe.
const NO_OLD_TRUNK = 'which this checkout no longer has';
const SAVE_IN_WORDS = 'commit the work in each worktree of the side, then remove those worktrees with git worktree remove';
const OPEN_IN_WORDS = `then open the side again with ${NODE_TRUNK} open and merge main into each of its worktrees`;
const PRE_MOVE_IN_WORDS = 'make a worktree of the commit before the move beside this folder, run its scripts/trunk.sh '
  + 'merge with bash from this folder, then remove that worktree';
const PLAN_LINES = 15;
const CLOSED = /^(done|dropped|superseded)/;
const BOX_OPEN = new RegExp(`^${BOX} \\]`);
const BARE = /^[A-Za-z0-9/._-]+$/;
// A value no quoting makes safe to type in every shell: the line says it in words instead.
const UNTYPABLE = /["$`\\]/;
const TARGET = /^([A-Za-z0-9_./-]+)[ \t]*:(?![:=])/;
const COMMENT = /^[ \t]*#/;
const RG_NONE_CALL = /(?<![A-Za-z0-9_./-])node +(?:[^ \t`'"/]+\/)*scripts\/rg-none\.mjs(?![A-Za-z0-9_-])/;
const WORKFLOW = /^\.github\/workflows\//;
const OTHER_HOOK = /^\.githooks\/[^/]+$/;
const ABSENT = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);
const PLACE = fileURLToPath(new URL('../place.mjs', import.meta.url));
const HOOKS_SCRIPT = 'scripts/hooks.mjs';
const NOTHING_STAGED = 'commit: nothing staged (no legacy file is committed here)';
const NOTHING_STAGED_LOCAL = 'commit: nothing staged (local only)';
const NO_REV = "the project's groundwork version";
// The lists' own manual items: an entry file with one writes an unfinished list map.
const ENTRY_ITEM = /^(?:package\.json|Makefile)[ :]/;
// The tail of a shell-only shape's manual item: Claude carries it into the db-push files.
const SHAPE_ITEM = 'the db-push pattern)';
const DB_PUSH_FILES = ['scripts/db-push.mjs', 'scripts/db-push.sh'];
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// A commit a printed command names: seven hex digits, or more where another object shares them.
const SHORT = '--short=7';
const FILE_MODES = new Set(['100644', '100755']);
const isWin = process.platform === 'win32';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const refusal = (reason, ...todo) => ({ reason, todo });
const arg = (v) => (BARE.test(v) ? v : `"${v}"`);
const typable = (...values) => values.every((v) => !UNTYPABLE.test(v));
const abs = (top, rel) => path.join(top, ...rel.split('/'));
const sorted = (items) => [...items].sort(byteCompare);

// read(), or null when the path is gone, below a file or a folder.
function orNull(read) {
  try {
    return read();
  } catch (err) {
    if (ABSENT.has(err?.code)) return null;
    throw err;
  }
}

const lstatOf = (file) => orNull(() => lstatSync(file));
const statOf = (file) => orNull(() => statSync(file));

// A path relative to a git's top, /-joined, that stays below it.
const safeRel = (rel) => typeof rel === 'string' && rel !== '' && !rel.includes('\\') && !path.posix.isAbsolute(rel)
  && !/^[A-Za-z]:/.test(rel) && rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

// The paths a manual item names in its git: the file it is about, each scripts/ path in its text, and the db-push
// files a shell-only shape is carried into. An item quoting the user's line (quoted gives its file) names that file
// only: a path the line holds is the user's text, which neither the move nor Claude writes.
const manualPaths = (quoted) => (item) => {
  if (quoted.has(item)) return [quoted.get(item)].filter(safeRel);
  const about = ITEM.exec(item)?.[1];
  const named = item.match(/(?<=[ (])scripts\/[A-Za-z0-9_./-]*[A-Za-z0-9_-]/g) ?? [];
  const shape = item.endsWith(SHAPE_ITEM) ? DB_PUSH_FILES : [];
  return [...(about === undefined ? [] : [about]), ...named, ...shape].filter(safeRel);
};

// The manual item quoting the user's line of file (its number from 1 first when known), kept in quoted with its file.
function lineItem(quoted, file, n, line) {
  const item = n === null ? `${file}: ${line}` : `${file}:${n}: ${line}`;
  quoted.set(item, file);
  return item;
}

// The ledger row-length check line of the legacy umbrella hook, which the docs gate now makes.
const isLedgerCheck = (line) => /(?<![A-Za-z0-9_.-])rg-none\.sh(?![A-Za-z0-9_-])/.test(line)
  && line.includes('.{300}') && line.includes('docs/ledger.md');

// ---- the project

/** The project the cwd's git holds: its canon top, the env every git call runs under, and the main checkout when the
 *  cwd's git is a linked worktree (else null). A folder in no git, or no git on PATH, is a setup error.
 *  @param {string} cwd  @returns {{root: string, env: NodeJS.ProcessEnv, linked: string | null}} */
export function projectOf(cwd) {
  if (resolveCommand('git', { trusted: true }) === null) throw new SetupError('git is not on the PATH');
  if (!insideGit(cwd)) throw new SetupError('not inside a git work tree');
  const env = gitEnv(cwd);
  // git's own --show-cdup is empty exactly at the top, whatever form its paths take.
  const here = canon(cwd);
  const root = canon(path.resolve(here, decoded(git(here, env, ['rev-parse', '--show-cdup']).stdout)));
  const dirOf = (flag) => path.resolve(root, decoded(git(root, env, ['rev-parse', flag]).stdout));
  const common = dirOf('--git-common-dir');
  return { root, env, linked: samePath(dirOf('--git-dir'), common) ? null : canon(path.dirname(common)) };
}

// A file of a git as bytes and, when they are UTF-8, as text (BOM dropped, CRLF folded) with its style (BOM, line
// ends); null when there is none.
function fileOf(top, rel) {
  const file = abs(top, rel);
  const bytes = orNull(() => readFileSync(file));
  if (bytes === null) return null;
  const utf8 = isUtf8(bytes);
  const read = utf8 ? readText(file) : null;
  return { bytes, utf8, text: read?.text ?? null, bom: read?.bom ?? false, eol: read?.eol ?? '\n' };
}

// Whether the file at rel is the template from would place there, as place.mjs judges it: equal after CR folding,
// with no BOM.
function sameAsTemplate(top, rel, from) {
  const have = readText(abs(top, rel));
  return !have.bom && have.text === readText(path.join(TEMPLATES, from)).text;
}

// What stops a write at rel: {kind: 'link', at} for a link at rel, a dangling link on the way or a link on the way
// that leaves the top; {kind: 'blocked', at} for a file where a folder must be; null when rel can be written (a live
// link on the way that stays inside the top is followed).
function wayOf(top, rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i += 1) {
    const at = parts.slice(0, i).join('/');
    const file = abs(top, at);
    const st = lstatOf(file);
    if (st === null) return null;
    if (st.isSymbolicLink()) {
      if (i === parts.length || statOf(file) === null || !insideTop(top, file)) return { kind: 'link', at };
    } else if (i < parts.length && !st.isDirectory()) {
      return { kind: 'blocked', at };
    }
  }
  return null;
}

// ---- refusals that hold for the whole project

function toolReason(s) {
  switch (s.state) {
    case 'missing': return `${s.tool} is missing`;
    case 'old': return `${s.tool} ${s.version} is too old (need ${s.need})`;
    case 'no-pcre2': return `${s.tool} ${s.version} has no PCRE2`;
    case 'windows-binary': return `${s.tool} is a Windows binary (${slash(s.path)})`;
    default: throw new TypeError(`migrate: unknown tool state ${s.state}`);
  }
}

// gitleaks and a PCRE2 rg: the gates the move installs run both.
function toolRefusals(root) {
  const host = hostOf();
  return ['gitleaks', 'rg'].flatMap((tool) => {
    const s = probeTool(tool, host, { cwd: root });
    return s.state === 'ok' ? [] : [refusal(toolReason(s), ...hintLines(tool, host))];
  });
}

const finish = (name) => (typable(name)
  ? `finish it: bash scripts/trunk.sh merge ${arg(name)}`
  : 'finish it with the merge command docs/runbooks/trunk.md gives for this side');

// Whether a side branch is merged into main; null when the branch is gone.
function mergedOf(top, name, env) {
  const ref = `refs/heads/${name}`;
  if (git(top, env, ['rev-parse', '-q', '--verify', ref], [0, 1, 128]).status !== 0) return null;
  return git(top, env, ['merge-base', '--is-ancestor', ref, 'refs/heads/main'], [0, 1, 128]).status === 0;
}

const direntsOf = (dir) => orNull(() => readdirSync(dir, { withFileTypes: true })) ?? [];

// The .md files below dir, folders walked, links not followed.
function markdownUnder(dir) {
  return direntsOf(dir).flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return markdownUnder(file);
    return e.isFile() && e.name.endsWith('.md') ? [file] : [];
  });
}

// The plans trunk reads: docs/plans/*.md but the handoff and the status board, and every .md under docs/archive/.
function planFiles(root) {
  const plans = path.join(root, 'docs', 'plans');
  const open = direntsOf(plans)
    .filter((e) => !e.isDirectory() && e.name.endsWith('.md') && !['handoff.md', 'status.md'].includes(e.name))
    .map((e) => path.join(plans, e.name))
    .filter((file) => statOf(file)?.isFile() === true);
  return [...open, ...markdownUnder(path.join(root, 'docs', 'archive'))];
}

const headOf = (file) => readText(file).text.split('\n').slice(0, PLAN_LINES);

// The side a plan's head names on its '> Side branch: <name> · ...' line, or null.
function sideOf(head) {
  const line = head.find((l) => /^>? ?Side branch: /.test(l));
  if (line === undefined) return null;
  const rest = line.replace(/^>? ?Side branch: */, '');
  const cut = rest.indexOf(' · ');
  return (cut === -1 ? rest : rest.slice(0, cut)).replace(/[ \t\r]+$/, '');
}

// The one plan of a side, or null when it has none or more than one.
function sidePlan(root, name) {
  const plans = planFiles(root).filter((file) => sideOf(headOf(file)) === name);
  return plans.length === 1 ? plans[0] : null;
}

// Whether the one plan of a side is closed: trunk's tidy keeps a side whose plan is open, missing or doubled.
function planClosed(root, name) {
  const plan = sidePlan(root, name);
  const state = plan === null ? null : stateOf(headOf(plan));
  return state !== null && CLOSED.test(state);
}

// Whether the one plan of a side is open with an open box, counted as trunk's merge counts them (a code block that
// never closes counts as one): a merge of part of the work leaves it so, and its side goes on.
function goesOn(root, name) {
  const plan = sidePlan(root, name);
  if (plan === null || planClosed(root, name)) return false;
  const { kept, unclosed } = outsideFences(readText(plan).text.split('\n'));
  return unclosed !== null || kept.some((l) => BOX_OPEN.test(l.text));
}

// Each folder of dir holding something, by name.
const busyFolders = (dir) => direntsOf(dir)
  .filter((e) => e.isDirectory() && direntsOf(path.join(dir, e.name)).length > 0).map((e) => e.name);

// A live pid: kill(pid, 0) works and it is no zombie, or it belongs to another user (EPERM).
function alive(pid) {
  try {
    process.kill(pid, 0);
    return !isZombie(pid);
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

// The trunk lock's holder while its pid lives: a first line that is no positive integer, an empty one included, is
// dead.
function liveLock(state) {
  const read = (name) => (orNull(() => readFileSync(path.join(state, 'lock', name), 'utf8')) ?? '')
    .split('\n')[0].replace(/\r$/, '');
  const pid = read('pid');
  if (!/^[1-9][0-9]*$/.test(pid) || !alive(Number(pid))) return null;
  const what = read('what');
  return { pid, what: what === '' ? '?' : what };
}

// Work the legacy trunk has in flight: a side branch not yet merged or not yet tidied in any git, a half merge, a
// temp placement, a live lock. Each is finished with the project's own trunk before the move.
function sideRefusals(root, gits, env) {
  const sides = new Map();
  for (const { top } of gits) {
    for (const name of markersOf(top, env)) {
      const merged = mergedOf(top, name, env);
      if (merged !== null) sides.set(name, (sides.get(name) ?? true) && merged);
    }
  }
  // A side merged with part of its plan still open goes on, as an open one does.
  const out = sorted(sides.keys()).map((name) => (sides.get(name) && !goesOn(root, name)
    ? refusal(`side branch ${name} is merged but not tidied`, planClosed(root, name)
      ? `tidy it: ${TIDY}` : `close its plan (Status: done) as docs/runbooks/trunk.md says, then: ${TIDY}`)
    : refusal(`side branch ${name} is open (opened by trunk.sh)`, finish(name))));
  const state = path.join(root, '.superpowers', 'trunk');
  const records = direntsOf(state).filter((e) => e.isFile()).map((e) => /^merge-(.+)\.rec$/.exec(e.name)?.[1]);
  for (const name of sorted(records.filter((n) => n !== undefined))) {
    out.push(refusal(`a trunk.sh merge of ${name} stopped half way (.superpowers/trunk/merge-${name}.rec)`, finish(name)));
  }
  for (const name of sorted(busyFolders(path.join(root, '.worktrees', '.trunk-tmp')))) {
    out.push(refusal(`a trunk.sh merge of ${name} left its temp placement (.worktrees/.trunk-tmp/${name})`, finish(name)));
  }
  return [...out, ...lockRefusals(root)];
}

// A live trunk lock: the move waits until that run ends.
function lockRefusals(root) {
  const lock = liveLock(path.join(root, '.superpowers', 'trunk'));
  return lock === null ? [] : [refusal(`trunk.sh is running (pid ${lock.pid}, ${lock.what})`, 'wait until it ends')];
}

// ---- what the legacy trunk left in a checkout that moved off it

// Whether the git at top has a worktree at the folder dir: git's record of it and the folder both there.
function hasWorktree(top, dir, env) {
  if (statOf(dir)?.isDirectory() !== true) return false;
  const r = git(top, env, ['worktree', 'list', '--porcelain'], [0, 128]);
  return r.status === 0 && decoded(r.stdout).split('\n')
    .some((line) => line.startsWith('worktree ') && samePath(line.slice('worktree '.length), dir));
}

// Whether the worktree at dir holds work not committed: anything its status lists, untracked files too.
function holdsWork(dir, env) {
  const r = git(dir, env, ['--no-optional-locks', 'status', '--porcelain'], [0, 128]);
  return r.status === 0 && r.stdout.length > 0;
}

// The ignored files of a worktree that are lost for good with it (secrets and local settings, which no commit holds);
// rebuildable ones such as node_modules/ are not looked at.
const PROTECTED = [':(glob)**/.env*', ':(glob)**/*.local.json', ':(exclude,glob)**/node_modules/**'];
const COPY_OUT = 'then put it back once the side is open again';

// What git worktree remove would delete with the worktree at dir (spot: its path from the root) that no status shows,
// a sentence line each: a file whose changes git hides there (skip-worktree, assume-unchanged), a protected ignored
// file that differs from the copy in the main checkout at top, a ref of the worktree's own.
function unseenLines(dir, spot, top, env) {
  const listed = (args) => zList(git(dir, env, args).stdout);
  const out = [];
  for (const item of listed(['ls-files', '-v', '-z'])) {
    const cut = item.indexOf(' ');
    const rel = item.slice(cut + 1);
    if (cut === -1 || !/^(?:S|[a-z])$/.test(item.slice(0, cut)) || lstatOf(abs(dir, rel)) === null) continue;
    out.push(`copy ${spot}/${rel} out of the side folder (git hides its changes, so no commit saves them and worktree `
      + `remove deletes them), ${COPY_OUT}`);
  }
  for (const rel of listed(['ls-files', '-z', '-o', '-i', '--exclude-standard', '--', ...PROTECTED])) {
    const mine = rel.endsWith('/') ? null : orNull(() => readFileSync(abs(dir, rel)));
    const main = orNull(() => readFileSync(abs(top, rel)));
    if (mine === null || (main !== null && mine.equals(main))) continue;
    out.push(`copy ${spot}/${rel} out of the side folder (git ignores it, so worktree remove deletes it), ${COPY_OUT}`);
  }
  const refs = decoded(git(dir, env, ['for-each-ref', '--format=%(refname)', 'refs/worktree/']).stdout);
  for (const ref of refs.split('\n').filter((l) => l !== '')) {
    out.push(`save ${ref} of ${spot} as a branch or a tag if you still need it (worktree remove deletes it)`);
  }
  return out;
}

// The line for the entry rel (relative to root) that the legacy trunk made as a link to the place mine names: a link
// is deleted; anything else is a copy that may hold edits, carried into that place first. None when it is not there.
function linkLine(root, rel, mine) {
  const st = lstatOf(abs(root, rel));
  if (st === null) return [];
  if (st.isSymbolicLink()) return [`delete the link ${rel}`];
  return [`move what was written in ${rel} into ${mine}, then delete it`];
}

// A line for each entry of an umbrella side's folder that the legacy trunk made as a link to the root's own.
const sideLinkLines = (root, name) => SIDE_LINKS.flatMap((entry) => linkLine(root, `.worktrees/${name}/${entry}`,
  `${entry} at the root`));

// A side the legacy trunk opened, in a checkout that moved: in each repo holding it, its work committed, what its
// status does not show saved by hand (unseenLines) and its worktree removed; in an umbrella its side folder's links
// dealt with; then node trunk opens it again (a side branch with no worktree gets one) and main is merged into each
// worktree, so the side holds the move. Each command runs from the root; a name or a repo folder no quoting makes safe
// gets the steps in words.
function legacySideRefusal(root, name, held, umbrella, env) {
  const reason = `side branch ${name} was opened by the bash trunk.sh of groundwork 1.0.0 or earlier, ${NO_OLD_TRUNK}`;
  const links = umbrella ? sideLinkLines(root, name) : [];
  const worktrees = held.filter((s) => hasWorktree(s.top, abs(root, s.spot), env));
  const unseen = (s) => unseenLines(abs(root, s.spot), s.spot, s.top, env);
  if (!typable(name, ...held.map((s) => s.key))) {
    return refusal(reason, ...worktrees.flatMap(unseen), SAVE_IN_WORDS, ...links, OPEN_IN_WORDS);
  }
  const todo = [];
  for (const s of worktrees) {
    if (holdsWork(abs(root, s.spot), env)) {
      todo.push(`git -C ${arg(s.spot)} add -A`,
        `git -C ${arg(s.spot)} commit -m "chore(${name}): save the side work before the node move"`);
    }
    todo.push(...unseen(s), umbrella ? `git -C ${arg(s.key)} worktree remove ${arg(path.posix.relative(s.key, s.spot))}`
      : `git worktree remove ${arg(s.spot)}`);
  }
  return refusal(reason, ...todo, ...links, `${NODE_TRUNK} open ${arg(name)}`,
    ...held.map((s) => `git -C ${arg(s.spot)} merge --no-edit main`));
}

// Whether the branch of a side has a commit of its own: its tip is not the main commit its marker kept when it opened.
function ownCommits(top, name, env) {
  const tip = git(top, env, ['rev-parse', '-q', '--verify', `refs/heads/${name}`], [0, 1, 128]);
  const start = git(top, env, ['config', '--local', '--get', `branch.${name}.trunk`], [0, 1]);
  return tip.status === 0 && decoded(tip.stdout) !== decoded(start.stdout);
}

// Whether a side the legacy trunk opened is merged and done: its branch is on main in every repo holding it, in one it
// has a commit of its own (a side just opened has none, so it is on main too), and its plan does not go on (a merge of
// part of the work leaves it open with open boxes). Any other side is made again like an open one.
const mergedSide = (root, name, held, env) => held.every((s) => mergedOf(s.top, s.name, env) === true)
  && held.some((s) => ownCommits(s.top, s.name, env)) && !goesOn(root, name);

// A merged side the legacy trunk opened, in a checkout that moved: node trunk's tidy removes it once its plan is
// closed. In an umbrella the links that trunk made go first, as node trunk's tidy keeps a side holding them: each
// repo worktree's CLAUDE.md, then the side folder's own.
function mergedSideRefusal(root, name, held, umbrella) {
  const tidy = `${NODE_TRUNK} tidy`;
  const links = umbrella
    ? [...held.flatMap((s) => linkLine(root, `${s.spot}/CLAUDE.md`, `${s.key}/CLAUDE.md`)), ...sideLinkLines(root, name)]
    : [];
  return refusal(`side branch ${name} is merged but not tidied`, ...links, planClosed(root, name)
    ? `tidy it: ${tidy}` : `close its plan (Status: done) as docs/runbooks/trunk.md says, then: ${tidy}`);
}

// A half merge the legacy trunk left, in a checkout that moved. In a single repo whose side is on main already and
// does not go on, the legacy trunk of a worktree of the commit before the move, run from the root (it finds the root
// through its own git), finishes it with no gate to run, then that worktree goes; without that commit, or with a
// folder or a name no quoting makes safe, those steps are in words. Any other record is deleted instead: for a side
// not on main that trunk would integrate a moved main, which has no legacy gate to run; for a side that goes on it
// stops at the plan's open boxes; in an umbrella, where it finishes with no gate only once every repo was raised,
// deleting the record serves either way. The side is then dealt with as any side it opened: made again from its
// branches with main merged in, or tidied once it is merged everywhere.
function preMoveRefusal(root, name, held, umbrella, env) {
  const reason = `a trunk.sh merge of ${name} stopped half way here, and this checkout no longer has trunk.sh`;
  if (umbrella || goesOn(root, name) || !held.every((s) => mergedOf(s.top, name, env) === true)) {
    return refusal(reason, `delete the record .superpowers/trunk/merge-${name}.rec`);
  }
  const move = moveCommitOf(root, env);
  const before = move === null ? null
    : git(root, env, ['rev-parse', '-q', '--verify', SHORT, `${move}^1`], [0, 1, 128]);
  const tmp = `../${path.basename(root)}${PRE_MOVE}`;
  if (before === null || before.status !== 0 || !typable(tmp, name)) return refusal(reason, PRE_MOVE_IN_WORDS);
  return refusal(reason, `git worktree add ${arg(tmp)} ${decoded(before.stdout)}`,
    `bash ${arg(`${tmp}/scripts/trunk.sh`)} merge ${arg(name)}`, `git worktree remove ${arg(tmp)}`);
}

// What the legacy trunk left in a checkout that moved off it (sides: legacySidesOf): each of its sides, merged
// (mergedSideRefusal) or not, then each half merge (preMoveRefusal) or temp placement of one of them, whose side's own
// steps wait until it is dealt with; a temp placement is swept by node trunk's tidy, which removes the temp worktrees
// and branches of a merge that died. A half merge or temp placement of a side node trunk opened is node trunk's own,
// as is a live lock, which refuses only beside other work (planOf).
function movedRefusals(root, sides, umbrella, env) {
  const names = new Set(sides.map((s) => s.name));
  const state = path.join(root, '.superpowers', 'trunk');
  const records = new Set(direntsOf(state).filter((e) => e.isFile()).map((e) => /^merge-(.+)\.rec$/.exec(e.name)?.[1])
    .filter((name) => names.has(name)));
  const temps = new Set(busyFolders(path.join(root, '.worktrees', '.trunk-tmp')).filter((name) => names.has(name)));
  const out = sorted([...names].filter((name) => !records.has(name) && !temps.has(name))).map((name) => {
    const held = sides.filter((s) => s.name === name);
    return mergedSide(root, name, held, env) ? mergedSideRefusal(root, name, held, umbrella)
      : legacySideRefusal(root, name, held, umbrella, env);
  });
  for (const name of sorted(new Set([...records, ...temps]))) {
    if (records.has(name)) out.push(preMoveRefusal(root, name, sides.filter((s) => s.name === name), umbrella, env));
    if (temps.has(name)) {
      out.push(refusal(`a trunk.sh merge of ${name} left its temp placement here, and this checkout no longer has trunk.sh`,
        `${NODE_TRUNK} tidy`));
    }
  }
  return out;
}

// ---- one git's plan

// The record of a move applied here and not finished (liveMoveOf, the rule state's trigger reads too), with done set
// when that apply reached its end: a finished move with none of its paths staged (a clone's move stages nothing) is
// planned again; a move that stopped part way is shown whatever the index holds; apply and undo drop a stale record.
// A record this tool did not write stops the plan, as it stops apply and undo.
function liveRecordOf(top, env) {
  const live = liveMoveOf(top, env, readRecord);
  return live === null ? null : { record: live.record, done: live.done };
}

// The stems whose scripts the git's commands are moved off (its own pristine or edited copies), and the stems its
// docs are (every stem with no foreign copy there).
function stemsOf(found, foreign) {
  const own = found.filter((f) => f.state !== 'foreign' && f.entry.project.endsWith('.sh'))
    .map((f) => path.posix.basename(f.entry.project, '.sh')).filter((stem) => STEMS.includes(stem) && !foreign.has(stem));
  return { commands: new Set(own), docs: new Set(STEMS.filter((stem) => !foreign.has(stem))) };
}

function jsonObject(text) {
  try {
    const doc = JSON.parse(text);
    return isObject(doc) ? doc : null;
  } catch {
    return null;
  }
}

// A file the move cannot read: a manual item, and its references are that item's.
function unreadable(plan, rel, why) {
  plan.manual.push(`${rel}: ${why}`);
  plan.unread.add(rel);
}

// An entry file's source (package.json as an object, the Makefile as text), or null when there is none or it cannot
// be read: that one is a manual item.
function entrySource(plan, top, rel) {
  const file = fileOf(top, rel);
  if (file === null) return null;
  if (!file.utf8) {
    unreadable(plan, rel, NOT_UTF8);
    return null;
  }
  if (rel !== 'package.json') return file.text;
  const doc = jsonObject(file.text);
  if (doc === null) unreadable(plan, rel, NOT_A_JSON_OBJECT);
  return doc;
}

// The [name, value] of each script whose value after differs from before, in file order.
function changedScripts(before, after) {
  const source = isObject(before) ? before : {};
  return Object.entries(after).filter(([name, value]) => typeof value === 'string' && value !== source[name]);
}

// Each target of a Makefile with its recipe lines, the tab dropped.
function recipesOf(text) {
  const recipes = new Map();
  let target = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('\t')) {
      if (target !== null) recipes.get(target).push(line.slice(1));
      continue;
    }
    const m = TARGET.exec(line);
    if (m !== null) {
      target = m[1];
      if (!recipes.has(target)) recipes.set(target, []);
    } else if (line.trim() !== '' && !line.startsWith('#')) {
      target = null;
    }
  }
  return recipes;
}

// The [target, line] of each recipe line after holds that its target did not hold before.
function changedRecipes(before, after) {
  const old = recipesOf(before);
  return [...recipesOf(after)].flatMap(([target, recipe]) => recipe
    .filter((line) => !(old.get(target) ?? []).includes(line)).map((line) => [target, line]));
}

// One entry file's lists into the plan; a list another entry file already made stays a manual item.
function takeLists(plan, rel, made) {
  for (const [name, entries] of Object.entries(made.lists)) {
    if (Object.hasOwn(plan.lists, name)) {
      plan.manual.push(`${rel} "${name}": another entry file makes this list too; write its ${CHECK_JSON} list by hand`);
      continue;
    }
    plan.lists[name] = entries;
    plan.listFrom[name] = rel;
    plan.entry.push(`${rel} ${name}: ${entries.length} entries -> ${CHECK_JSON} ${name}`);
  }
  plan.manual.push(...made.manual);
  plan.leave.push(...made.leave.map((file) => ({ path: file, reason: USER_SCRIPT })));
}

// The jobs of a workflow's lines: each key one level under jobs: with the index of its line and the end (exclusive)
// of its last line; comment lines are no key.
function jobsOf(lines) {
  const jobs = new Map();
  const top = lines.findIndex((l) => /^jobs:[ \t]*(?:#.*)?$/.test(l));
  if (top === -1) return jobs;
  let depth = null;
  let job = null;
  for (let i = top + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || COMMENT.test(line)) continue;
    const at = line.length - line.trimStart().length;
    if (at === 0) break;
    depth ??= at;
    if (at === depth) {
      const name = /^ *([A-Za-z0-9_-]+):[ \t]*(?:#.*)?$/.exec(line)?.[1];
      job = name === undefined ? null : { at: i, end: i + 1 };
      if (name !== undefined && !jobs.has(name)) jobs.set(name, job);
    } else if (at > depth && job !== null) {
      job.end = i + 1;
    }
  }
  return jobs;
}

// The gate chain of an infra project: the last one-line run step of ci.yml's check job, or null.
function infraChain(top) {
  const file = fileOf(top, CI_YML);
  if (file === null || !file.utf8) return null;
  const lines = file.text.split('\n');
  const job = jobsOf(lines).get('check');
  if (job === undefined) return null;
  const runs = lines.slice(job.at + 1, job.end).flatMap((line) => {
    const value = RUN_STEP.test(line) ? RUN_KEY.exec(line)?.[2]?.trim() : undefined;
    return value === undefined || value === '' || /^[|>]/.test(value) ? [] : [value];
  });
  return runs.at(-1) ?? null;
}

// The infra entry: with no package.json check script and no Makefile check target (and both readable), the chain
// ci.yml's check job runs becomes the check list, and the gate it types maps to the node gate.
function infraOf(plan, top, ctx, { pkg, make }) {
  const hasCheck = (isObject(pkg?.scripts) && typeof pkg.scripts.check === 'string')
    || (make !== null && recipesOf(make).has('check'));
  if (hasCheck || ENTRY_FILES.some((rel) => plan.unread.has(rel))) return;
  const chain = infraChain(top);
  if (chain === null) return;
  const made = chainToList(chain, { ...ctx, lists: new Set() });
  if (!made.ok) {
    plan.manual.push(`${CI_YML} "check": ${made.reason}; write its ${CHECK_JSON} list by hand`);
    return;
  }
  takeLists(plan, CI_YML, { lists: { check: made.entries }, manual: [], leave: made.leave });
  plan.infra = chain;
}

// The entry files after the move: their lists, the scripts and recipes that change, the infra entry of a code git,
// then the shell-only shapes.
function entriesOf(plan, top, ctx, { pattern, umbrellaRoot }) {
  const pkg = entrySource(plan, top, 'package.json');
  const make = entrySource(plan, top, 'Makefile');
  if (pkg !== null) {
    const made = packageToLists(pkg, ctx);
    takeLists(plan, 'package.json', made);
    plan.alias.push(...changedScripts(pkg.scripts, made.scripts).map(([name, value]) => `package.json ${name}: ${value}`));
    plan.scripts = made.scripts;
  }
  if (make !== null) {
    const made = makefileToLists(make, ctx);
    takeLists(plan, 'Makefile', made);
    plan.alias.push(...changedRecipes(make, made.text).map(([target, line]) => `Makefile ${target}: ${line}`));
    plan.makefile = made.text;
  }
  if (!umbrellaRoot) infraOf(plan, top, ctx, { pkg, make });
  const dbPush = fileOf(top, 'scripts/db-push.sh');
  const shapes = convertShellOnly({
    ...(plan.scripts === null ? {} : { pkg: { scripts: plan.scripts } }),
    ...(plan.makefile === null ? {} : { makefile: plan.makefile }),
    ...(dbPush?.utf8 ? { dbPushSh: dbPush.text } : {}),
  }, pattern);
  const writes = shapes.writes.map((w) => w.path);
  const note = writes.length === 0 ? ''
    : ` (writes ${writes.join(', ')}${shapes.removes.length === 0 ? '' : `; removes ${shapes.removes.join(', ')}`})`;
  const noted = (value) => (writes.some((w) => value.includes(w)) ? `${value}${note}` : value);
  if (shapes.scripts !== undefined) {
    plan.shellOnly.push(...changedScripts(plan.scripts, shapes.scripts)
      .map(([name, value]) => `package.json ${name}: ${noted(value)}`));
    plan.scripts = shapes.scripts;
  }
  if (shapes.makefile !== undefined) {
    plan.shellOnly.push(...changedRecipes(plan.makefile, shapes.makefile)
      .map(([target, line]) => `Makefile ${target}: ${noted(line)}`));
    plan.makefile = shapes.makefile;
  }
  plan.writes = shapes.writes;
  plan.removes = shapes.removes;
  plan.manual.push(...shapes.manual);
  plan.followUps.push(...shapes.followUps);
  plan.entryWrites = [...(pkg !== null && changedScripts(pkg.scripts, plan.scripts).length > 0 ? ['package.json'] : []),
    ...(make !== null && plan.makefile !== make ? ['Makefile'] : []),
    ...(Object.keys(plan.lists).length > 0 ? [CHECK_JSON] : [])];
}

// A hook with its legacy calls rewritten on every line that is no comment (the ledger check line dropped from an
// edited legacy hook), added when a line changed or always is set.
function rewriteHook(plan, top, rel, stems, { edited = false, always = false } = {}) {
  const file = fileOf(top, rel);
  if (file === null) return;
  if (!file.utf8) {
    unreadable(plan, rel, NOT_UTF8);
    return;
  }
  const ctx = { stems, gate: {}, lists: new Set() };
  let n = 0;
  const out = [];
  for (const line of file.text.split('\n')) {
    if (COMMENT.test(line)) {
      out.push(line);
    } else if (edited && isLedgerCheck(line)) {
      n += 1;
    } else {
      const next = rewriteTokens(line, ctx);
      if (next !== line) n += 1;
      out.push(next);
    }
  }
  if (n > 0 || always) plan.hooks.push({ path: rel, how: 'rewritten', n, text: out.join('\n') });
}

// The pre-commit hook replaced when pristine and rewritten when edited (refused when its bytes are not UTF-8, as the
// hook bundle is placed over it only once rewritten); any other hook file, and a pre-commit groundwork did not write,
// rewritten when it calls a legacy script.
function hooksOf(plan, g, stems) {
  const hook = g.found.find((f) => f.path === HOOK);
  if (hook?.state === 'pristine') {
    plan.hooks.push({ path: HOOK, how: 'replaced' });
  } else if (hook?.state === 'edited' && fileOf(g.top, HOOK)?.utf8 === false) {
    plan.refusals.push(refusal(`${g.show(HOOK)} is not UTF-8; save it as UTF-8`));
  } else if (hook?.state === 'edited') {
    rewriteHook(plan, g.top, HOOK, stems, { edited: true, always: true });
  } else if (hook?.state === 'foreign') {
    rewriteHook(plan, g.top, HOOK, stems);
  }
  for (const { file } of g.refs) if (OTHER_HOOK.test(file) && file !== HOOK) rewriteHook(plan, g.top, file, stems);
}

// ---- docs, settings, .gitattributes and the workflows

// The typed gate commands of each list being written, each with its node form: its entry file's commands, or the
// chain ci.yml types in an infra project.
function gateOf(plan) {
  const gate = {};
  for (const [list, from] of Object.entries(plan.listFrom)) {
    for (const key of from === CI_YML ? [plan.infra] : GATE_KEYS[from]?.[list] ?? []) gate[key] = listCommand(list);
  }
  return gate;
}

// The done-gate cell of each Repo map row whose repo runs the node gate after the move (a code git this run moves,
// or a folder already holding scripts/check.mjs), its typed gates in node form run from the umbrella root:
// node <folder>/scripts/check.mjs. A row of a folder no shell takes as typed is left for Claude. Returns the number
// of rows rewritten that the line map left as they were (old holds the doc's lines before the move): a row it changed
// is counted once, with its changes.
function repoGatesOf(out, left, g, old) {
  let n = 0;
  for (const { at, folder } of repoMapRows(out) ?? []) {
    const cells = out[at].split('|');
    if (cells[4] === undefined) continue;
    const gate = g.moved.get(slash(folder))
      ?? (statOf(abs(g.top, `${folder}/${CHECK_MJS}`))?.isFile() === true ? TYPED_GATES : {});
    const script = `node ${arg(`${folder}/${CHECK_MJS}`)}`;
    const rooted = Object.fromEntries(Object.entries(gate)
      .map(([key, node]) => [key, `${script}${node.slice(FILLS.cmd_check.length)}`]));
    const cell = rewriteTokens(cells[4], { stems: new Set(), gate: rooted, lists: new Set() });
    if (cell === cells[4]) continue;
    if (!typable(folder)) {
      left.push({ at, line: out[at] });
      continue;
    }
    if (old.has(out[at])) n += 1;
    cells[4] = cell;
    out[at] = cells.join('|');
  }
  return n;
}

// lines through the line map: the lines they become, the number changed, and each line left for Claude with its
// index among the lines returned. A last empty line, which no row matches and no rule rewrites, ends the text, so the
// lines before it are the ones returned, none when every line went.
function mapLines(lines, map, ctx) {
  const mapped = applyLineMap([...lines, ''].join('\n'), map, ctx);
  return {
    lines: mapped.text.split('\n').slice(0, -1),
    changed: mapped.changed,
    residual: mapped.residual.map((r) => ({ at: r.at, line: r.line })),
  };
}

// The index of the line the Shell and Hooks lines go after, or -1: a repo's Git line, or the Docs language line of an
// umbrella root's shared conventions.
function anchorOf(lines, umbrellaRoot) {
  if (!umbrellaRoot) return lines.findIndex((l) => l.startsWith('- Git:'));
  const at = lines.findIndex((l) => l.startsWith('## Shared conventions'));
  for (let i = at + 1; at !== -1 && i < lines.length && !lines[i].startsWith('## '); i += 1) {
    if (lines[i].startsWith('- Docs language:')) return i;
  }
  return -1;
}

// The Shell and Hooks lines a CLAUDE.md lacks inserted after their anchor, from the template it comes from with the
// gate slots filled; each line left for Claude below the anchor moves down, and a slot still unfilled is one more.
// No anchor is a manual item. Returns the number of lines inserted.
function withConventions(plan, out, left, umbrellaRoot) {
  const template = readText(path.join(TEMPLATES, umbrellaRoot ? 'CLAUDE.umbrella.md.tmpl' : 'CLAUDE.md.tmpl')).text.split('\n');
  const add = CONVENTIONS.filter((prefix) => !out.some((l) => l.startsWith(prefix)))
    .map((prefix) => template.find((l) => l.startsWith(prefix))).filter((line) => line !== undefined)
    .map((line) => line.replace(SLOT, (m, name) => (Object.hasOwn(FILLS, name) ? FILLS[name] : m)));
  if (add.length === 0) return 0;
  const at = anchorOf(out, umbrellaRoot);
  if (at === -1) {
    plan.manual.push(`${CLAUDE}: insert the Shell and Hooks lines`);
    return 0;
  }
  out.splice(at + 1, 0, ...add);
  for (const r of left) if (r.at > at) r.at += add.length;
  add.forEach((line, k) => {
    if (line.includes('{{')) left.push({ at: at + 1 + k, line });
  });
  return add.length;
}

// A moved CLAUDE.md longer than the docs gate's cap is a manual item: an umbrella root's, which every repo session
// loads too, has the smaller one.
function capOf(plan, text, file, umbrellaRoot) {
  const cap = umbrellaRoot ? UMBRELLA_CLAUDE_MAX : CLAUDE_MAX;
  const size = (file.bom ? 3 : 0) + Buffer.byteLength(text.replaceAll('\n', file.eol));
  if (size > cap) plan.manual.push(`${CLAUDE}: ${size} bytes after the move, over the cap ${cap}; shorten the shared rules`);
}

// One doc after the move, added to the plan when it changes: a pristine trunk runbook is today's whole where the git
// gets the node trunk; any other goes through the line map (a ledger up to its first table row, a closed plan or spec
// not at all), each line it leaves for Claude a manual item; the CLAUDE.md at the top also gains the Shell and Hooks
// lines and is held to its cap, and an umbrella root's names each moved repo's node gate in its Repo map. A doc that
// is not UTF-8 is never rewritten (the plan refuses one that holds a reference).
function docOf(plan, g, f, { map, ctx, umbrellaRoot }) {
  const file = fileOf(g.top, f.file);
  if (file === null || !file.utf8) return;
  const all = file.text.split('\n');
  if (f.file === RUNBOOK && plan.stems.docs.has('trunk')
    && g.found.some((x) => x.path === RUNBOOK && x.state === 'pristine')) {
    const text = readText(path.join(TEMPLATES, 'docs', 'runbook-trunk.md')).text;
    const old = new Set(all);
    const n = text.split('\n').filter((line) => !old.has(line)).length;
    if (text !== file.text) plan.docs.push({ path: f.file, text, n, tracked: f.tracked });
    return;
  }
  const read = scannedLines(file.text, f.kind);
  if (f.kind === 'open-doc' && read.length === 0) return;
  const head = f.kind === 'ledger' ? read.length : all.length;
  const mapped = mapLines(all.slice(0, head), map, ctx);
  const out = [...mapped.lines, ...all.slice(head)];
  const left = mapped.residual;
  const rows = f.file === CLAUDE && umbrellaRoot ? repoGatesOf(out, left, g, new Set(all)) : 0;
  const added = f.file === CLAUDE ? withConventions(plan, out, left, umbrellaRoot) : 0;
  for (const r of left.sort((a, b) => a.at - b.at)) plan.manual.push(lineItem(plan.quoted, f.file, r.at + 1, r.line));
  const text = out.join('\n');
  if (text === file.text) return;
  plan.docs.push({ path: f.file, text, n: mapped.changed + rows + added, tracked: f.tracked });
  if (f.file === CLAUDE) capOf(plan, text, file, umbrellaRoot);
}

// Why the move cannot read the permission lists of a settings file, or null.
function settingsProblem(file, doc) {
  if (!file.utf8) return NOT_UTF8;
  if (doc === null) return NOT_A_JSON_OBJECT;
  const perms = doc.permissions;
  if (perms === undefined) return null;
  if (!isObject(perms)) return 'permissions is not an object; fix it and run again';
  const bad = ['allow', 'deny', 'ask'].find((list) => perms[list] !== undefined && !Array.isArray(perms[list]));
  return bad === undefined ? null : `permissions.${bad} is not a list; fix it and run again`;
}

// A permission list's entries after the move, each with the index it had in the list (null for one the move adds).
// twinned(entry) gives the entry, then its PowerShell twin when the list lacks it; count.added counts the twins.
function twinner(list, count) {
  const have = new Set(list);
  return (entry) => {
    const twin = twinOf(entry.value);
    if (twin === null || have.has(twin)) return [entry];
    have.add(twin);
    count.added += 1;
    return [entry, { value: twin, at: null }];
  };
}

const indexed = (list) => list.map((value, at) => ({ value, at }));

// Each Bash rule of deny and ask followed by its PowerShell twin, and the Get-Content twin after the last Read deny.
function twinLists(perms, count) {
  const lists = {};
  for (const name of ['deny', 'ask'].filter((list) => perms[list] !== undefined)) {
    lists[name] = indexed(perms[name]).flatMap(twinner(perms[name], count));
  }
  if (lists.deny === undefined || perms.deny.includes(GET_CONTENT)) return lists;
  const last = lists.deny.findLastIndex((e) => typeof e.value === 'string' && e.value.startsWith('Read('));
  if (last !== -1) {
    lists.deny.splice(last + 1, 0, { value: GET_CONTENT, at: null });
    count.added += 1;
  }
  return lists;
}

// Each allow rule calling a legacy script rewritten (count.rewritten) and followed by its twin.
function allowList(perms, ctx, count) {
  const twinned = twinner(perms.allow, count);
  return indexed(perms.allow).flatMap((entry) => {
    const next = typeof entry.value === 'string' ? rewriteTokens(entry.value, ctx) : entry.value;
    if (next === entry.value) return [entry];
    count.rewritten += 1;
    return twinned({ value: next, at: entry.at });
  });
}

const RULE_LINE = /^([ \t]*)("(?:[^"\\]|\\.)*")[ \t]*(,?)[ \t]*$/;
const LIST_END = /^[ \t]*\][ \t]*,?[ \t]*$/;
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// lines with the permission list name (was: its rules before the move) written as entries, or null when its lines
// are neither one list on one line (inlineList) nor one rule per line (blockList).
function listLines(lines, name, was, entries) {
  const key = new RegExp(`^[ \\t]*${JSON.stringify(name)}[ \\t]*:[ \\t]*\\[`);
  const from = lines.findIndex((l) => /^[ \t]*"permissions"[ \t]*:/.test(l));
  const at = from === -1 ? -1 : lines.findIndex((l, i) => i > from && key.test(l));
  if (at === -1) return null;
  const head = key.exec(lines[at])[0];
  const rest = lines[at].slice(head.length);
  if (rest.trim() !== '') return inlineList(lines, at, head, rest, { was, entries });
  return blockList(lines, at, { was, entries });
}

// A list on one line written again on that line, its rules joined by ', '.
function inlineList(lines, at, head, rest, { was, entries }) {
  const end = rest.lastIndexOf(']');
  const tail = end === -1 ? '' : rest.slice(end + 1);
  if (end === -1 || !/^[ \t]*,?[ \t]*$/.test(tail) || !sameJson(jsonList(rest.slice(0, end)), was)) return null;
  const line = `${head}${entries.map((e) => JSON.stringify(e.value)).join(', ')}${rest.slice(end)}`;
  return [...lines.slice(0, at), line, ...lines.slice(at + 1)];
}

// A list of one rule per line after its key line at: each rule it had keeps its line, written again with its indent
// when its comma changes or it was rewritten; each new rule takes a line of its own with the indent of the rule before
// it.
function blockList(lines, at, { was, entries }) {
  const close = lines.findIndex((l, i) => i > at && LIST_END.test(l));
  const rules = lines.slice(at + 1, close).map((l) => RULE_LINE.exec(l));
  const kept = rules.every((m, k) => m !== null && jsonOf(m[2]) === was[k]);
  if (close === -1 || rules.length !== was.length || !kept) return null;
  let indent = rules[0]?.[1] ?? '';
  const body = entries.map((e, k) => {
    const comma = k < entries.length - 1 ? ',' : '';
    if (e.at === null) return `${indent}${JSON.stringify(e.value)}${comma}`;
    const [line, own, token, had] = rules[e.at];
    indent = own;
    if (e.value !== was[e.at]) return `${indent}${JSON.stringify(e.value)}${comma}`;
    return had === comma ? line : `${indent}${token}${comma}`;
  });
  return [...lines.slice(0, at + 1), ...body, ...lines.slice(close)];
}

// The value of a JSON list's inside (the text between its brackets), or of one JSON string; undefined when it is none.
function jsonList(inner) {
  try {
    return JSON.parse(`[${inner}]`);
  } catch {
    return undefined;
  }
}

const jsonOf = (token) => jsonList(token)?.[0];

// The settings text with each changed permission list written in place (listLines), every other line kept; the whole
// file written again in its indent when a list's lines have another shape or the text does not read back as after.
function settingsText(text, after, lists, perms) {
  let lines = text.split('\n');
  for (const [name, entries] of Object.entries(lists)) {
    if (entries.every((e, k) => e.at === k && e.value === perms[name][k]) && entries.length === perms[name].length) continue;
    lines = lines === null ? null : listLines(lines, name, perms[name], entries);
  }
  const out = lines?.join('\n') ?? null;
  if (out !== null && sameJson(jsonObject(out), after)) return out;
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? 2;
  return `${JSON.stringify(after, null, indent)}${text.endsWith('\n') ? '\n' : ''}`;
}

// The permission lists after the move: twinLists, then allowList, written in place (settingsText). A deny or ask rule
// that still names a legacy script is a manual item.
function settingsOf(plan, g) {
  const file = fileOf(g.top, SETTINGS);
  if (file === null) return;
  const doc = file.utf8 ? jsonObject(file.text) : null;
  const problem = settingsProblem(file, doc);
  if (problem !== null) {
    unreadable(plan, SETTINGS, problem);
    return;
  }
  const perms = doc.permissions;
  if (perms === undefined) return;
  const ctx = { stems: plan.stems.docs, gate: {}, lists: new Set() };
  const count = { added: 0, rewritten: 0 };
  const lists = { ...twinLists(perms, count), ...(perms.allow === undefined ? {} : { allow: allowList(perms, ctx, count) }) };
  const values = Object.fromEntries(Object.entries(lists).map(([name, entries]) => [name, entries.map((e) => e.value)]));
  const after = { ...doc, permissions: { ...perms, ...values } };
  const { added, rewritten } = count;
  const text = added + rewritten === 0 ? file.text : settingsText(file.text, after, lists, perms);
  if (text !== file.text) plan.settings = { text, added, rewritten };
  settingsManual(plan, text, [...values.deny ?? [], ...values.ask ?? []], ctx);
}

// Each deny or ask rule that still names a legacy script, a manual item at its line of the settings text.
function settingsManual(plan, text, rules, ctx) {
  const all = text.split('\n');
  for (const rule of rules) {
    if (typeof rule !== 'string' || rewriteTokens(rule, ctx) === rule) continue;
    plan.manual.push(lineItem(plan.quoted, SETTINGS, jsonLineOf(all, rule), rule));
  }
}

// .gitattributes after the move: placed when absent; else each line of today's file it lacks (comments and blank
// lines aside) appended in its own style. Nothing is renormalized.
function attributesOf(plan, g) {
  if (lstatOf(abs(g.top, ATTRIBUTES)) === null) {
    plan.attributes = { how: 'created' };
    return;
  }
  const file = fileOf(g.top, ATTRIBUTES);
  if (file === null) return;
  if (!file.utf8) {
    unreadable(plan, ATTRIBUTES, NOT_UTF8);
    return;
  }
  const have = new Set(file.text.split('\n'));
  const add = readText(path.join(TEMPLATES, 'gitattributes')).text.split('\n')
    .filter((line) => line.trim() !== '' && !COMMENT.test(line) && !have.has(line));
  if (add.length === 0) return;
  const gap = file.text === '' || file.text.endsWith('\n') ? '' : '\n';
  plan.attributes = { how: 'appended', text: `${file.text}${gap}${add.join('\n')}\n`, n: add.length };
}

// Which lines of a workflow run a command: a run: key's line and the lines of the block it opens with | or >.
function runLines(lines) {
  const out = lines.map(() => false);
  for (let i = 0; i < lines.length; i += 1) {
    const m = RUN_KEY.exec(lines[i]);
    if (m === null) continue;
    out[i] = true;
    if (!/^[|>]/.test(m[2] ?? '')) continue;
    const key = m[1].length;
    while (i + 1 < lines.length
      && (lines[i + 1].trim() === '' || lines[i + 1].length - lines[i + 1].trimStart().length > key)) {
      i += 1;
      out[i] = true;
    }
  }
  return out;
}

// Today's setup-node step of ci.yml: its uses line and the deeper lines after it, with the indent of its dash.
function setupNodeStep() {
  const lines = readText(path.join(TEMPLATES, 'gates', 'ci.yml')).text.split('\n');
  const at = lines.findIndex((l) => SETUP_NODE.test(l));
  if (at === -1) throw new SetupError("groundwork's ci.yml has no setup-node step; reinstall the plugin");
  const indent = SETUP_NODE.exec(lines[at])[1].length;
  const step = [lines[at]];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '' || line.length - line.trimStart().length <= indent) break;
    step.push(line);
  }
  return { step, indent };
}

// ci.yml's check job and an e2e job with today's setup-node step right before their first run step, re-indented to
// that step, unless the job already uses setup-node: the jobs that gained it, in file order. No check job, or a job
// with no run step, is a manual item.
function withSetupNode(plan, lines) {
  const jobs = jobsOf(lines);
  const todo = `add the setup-node step of groundwork's ci.yml before the step that runs the gate`;
  if (!jobs.has('check')) plan.manual.push(`${CI_YML}: no check job; ${todo}`);
  const { step, indent } = setupNodeStep();
  const inserts = [];
  for (const name of SETUP_JOBS.filter((job) => jobs.has(job))) {
    const { at, end } = jobs.get(name);
    const body = lines.slice(at + 1, end);
    if (body.some((l) => USES_SETUP_NODE.test(l))) continue;
    const k = body.findIndex((l) => RUN_STEP.test(l));
    if (k === -1) {
      plan.manual.push(`${CI_YML}: the ${name} job has no run step; ${todo}`);
      continue;
    }
    const delta = RUN_STEP.exec(body[k])[1].length - indent;
    inserts.push({ name, at: at + 1 + k, lines: step.map((l) => (delta >= 0 ? `${' '.repeat(delta)}${l}` : l.slice(-delta))) });
  }
  // From the last, so no insertion moves one still to come.
  for (const ins of [...inserts].sort((a, b) => b.at - a.at)) lines.splice(ins.at, 0, ...ins.lines);
  return inserts.sort((a, b) => a.at - b.at).map((ins) => ins.name);
}

// A workflow after the move, added to the plan when it changes: its run lines (a block's lines too) through the line
// map with the git's command stems and typed gates, every other line, comments too, with its doc stems and no gate;
// ci.yml also gains the setup-node step. Each line left for Claude is a manual item.
function workflowOf(plan, g, rel, map) {
  const file = fileOf(g.top, rel);
  if (file === null) return;
  if (!file.utf8) {
    unreadable(plan, rel, NOT_UTF8);
    return;
  }
  const lines = file.text.split('\n');
  const jobs = rel === CI_YML ? withSetupNode(plan, lines) : [];
  const run = runLines(lines);
  const runCtx = { stems: plan.stems.commands, gate: plan.gate, lists: new Set() };
  const textCtx = { stems: plan.stems.docs, gate: {}, lists: new Set() };
  const out = [];
  let runs = 0;
  lines.forEach((line, i) => {
    const mapped = mapLines([line], map, run[i] ? runCtx : textCtx);
    for (const r of mapped.residual) plan.manual.push(lineItem(plan.quoted, rel, out.length + r.at + 1, r.line));
    if (run[i] && mapped.changed > 0) runs += 1;
    out.push(...mapped.lines);
  });
  const text = out.join('\n');
  if (text !== file.text) plan.ci.push({ path: rel, text, jobs, runs });
}

// The files the move rewrites beyond the scripts, the entry and the hooks: every doc the reference scan reads, the
// settings, .gitattributes and every workflow.
function textsOf(plan, g, umbrellaRoot) {
  const { map } = g.shared;
  plan.gate = gateOf(plan);
  const files = scannedFiles(g.top, g.env);
  const ctx = { stems: plan.stems.docs, gate: plan.gate, lists: new Set() };
  for (const f of files.filter((x) => x.file.endsWith('.md') && !OTHER_HOOK.test(x.file))) {
    docOf(plan, g, f, { map, ctx, umbrellaRoot });
  }
  settingsOf(plan, g);
  attributesOf(plan, g);
  for (const f of files.filter((x) => WORKFLOW.test(x.file))) workflowOf(plan, g, f.file, map);
}

// ---- the leftover sweep

// The line numbers (from 1) of each rule of a Makefile by its target: the target line and its recipe lines.
function ruleLines(text) {
  const rules = new Map();
  let target = null;
  text.split('\n').forEach((line, i) => {
    if (line.startsWith('\t')) {
      if (target !== null) rules.get(target).add(i + 1);
      return;
    }
    const m = TARGET.exec(line);
    if (m !== null) {
      target = m[1];
      if (!rules.has(target)) rules.set(target, new Set());
      rules.get(target).add(i + 1);
    } else if (line.trim() !== '' && !line.startsWith('#')) {
      target = null;
    }
  });
  return rules;
}

// Whether a manual item already names a reference: the move could not read its file, or an item about that file gives
// its line number, or the script or Makefile target holding it.
function namedBy(g, items) {
  const parsed = items.map((item) => ITEM.exec(item)).filter((m) => m !== null)
    .map(([, about, name, n]) => ({ about, name, n: n === undefined ? null : Number(n) }));
  const make = new Map();
  const rulesOf = (file) => {
    if (!make.has(file)) make.set(file, ruleLines(fileOf(g.top, file)?.text ?? ''));
    return make.get(file);
  };
  const names = (it, file, ref) => it.name === ref.name || (file === 'Makefile' && rulesOf(file).get(it.name)?.has(ref.n) === true);
  return (file, ref) => g.unread.has(file) || parsed.some((it) => it.about === file
    && ((it.n !== null && it.n === ref.n) || (it.name !== undefined && names(it, file, ref))));
}

// The references the git still holds once the move wrote it, as the reference scan finds them, that no manual item
// names: each one a manual item, in file and line order.
function leftovers(g, env, items) {
  const named = namedBy(g, items);
  const order = (ref) => ref.n ?? Number.MAX_SAFE_INTEGER;
  return refLinesOf(g.top, g.scan, env).flatMap(({ file, refs }) => refs.filter((ref) => !named(file, ref))
    .sort((a, b) => order(a) - order(b)).map((ref) => lineItem(g.quoted, file, ref.n, ref.line)));
}

// Whether anything the move leaves still runs the rg-none gate: a list step, a script or recipe, a rewritten hook, or
// a doc or workflow line once moved.
function callsRgNone(plan, g, stems, map) {
  if (JSON.stringify(plan.lists).includes('"scripts/rg-none.mjs"')) return true;
  const texts = [...Object.values(plan.scripts ?? {}).filter((v) => typeof v === 'string'), plan.makefile ?? '',
    ...plan.hooks.filter((h) => h.text !== undefined).map((h) => h.text)];
  if (texts.some((text) => RG_NONE_CALL.test(text))) return true;
  return g.refs.some(({ file }) => {
    const docs = file.endsWith('.md');
    if (!docs && !WORKFLOW.test(file)) return false;
    const read = fileOf(g.top, file);
    const ctx = { stems: docs ? stems.docs : stems.commands, gate: {}, lists: new Set() };
    return read?.utf8 === true && RG_NONE_CALL.test(applyLineMap(read.text, map, ctx).text);
  });
}

// The bundles the git gets, in manifest order: each pristine or edited copy's (the ui-tokens unit only when none of
// it is edited; rg-none only while something still calls it), check in a code git, secret beside the rotation
// runbook, the hook bundle always, so the git gets hooks.mjs, and the secret-scan workflow in an umbrella root with a
// remote, since that docs git has no other CI.
function bundlesOf(g, { edited, umbrellaRoot, rgNone }) {
  const { manifest } = g.shared;
  const names = new Set();
  for (const f of g.found) {
    const name = f.state === 'foreign' ? undefined : manifest.legacy[f.entry.template];
    if (name === undefined || name === 'rg-none' || HOOK_BUNDLES.has(name)) continue;
    if (name !== 'ui-tokens' || !edited.has('ui-tokens')) names.add(name);
  }
  if (!umbrellaRoot) names.add('check');
  if (lstatOf(abs(g.top, ROTATION)) !== null) names.add('secret');
  if (rgNone) names.add('rg-none');
  names.add(umbrellaRoot ? 'hook-umbrella' : 'hook');
  if (umbrellaRoot && decoded(git(g.top, g.env, ['remote']).stdout) !== '') names.add('secrets-workflow');
  return Object.keys(manifest.bundles).filter((name) => names.has(name));
}

// Each file the bundles place, the first listing of a path winning: its bundle and template.
function destinationsOf(bundles, manifest) {
  const out = new Map();
  for (const name of bundles) {
    for (const { from, to } of manifest.bundles[name]) if (!out.has(to)) out.set(to, { bundle: name, from });
  }
  return out;
}

const nodePathOf = (entry) => path.posix.join(path.posix.dirname(entry.project),
  `${path.posix.basename(entry.project, '.sh')}.mjs`);

// The diff of an edited copy from commit (an abbreviation) as a command typed from the project root, or null when
// its words cannot be typed.
function diffCommand(key, commit, rel) {
  if (!typable(key, rel)) return null;
  const diff = `diff ${commit} HEAD -- ${arg(rel)}`;
  return key === '.' ? `git ${diff}` : `git -C ${arg(key)} ${diff}`;
}

function numstat(top, sha, rel, env) {
  const args = ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--numstat', sha, 'HEAD', '--', rel];
  const r = git(top, env, args);
  const m = /^(\d+|-)\t(\d+|-)\t/.exec(r.stdout.toString('utf8'));
  return m === null ? ['0', '0'] : [m[1], m[2]];
}

// An edited legacy script: removed, its edit carried into the node script by hand from the oldest commit holding
// groundwork's copy. Without such a commit (an untracked copy has none at HEAD) the move is refused.
function editedScript(plan, g, f, carries) {
  plan.remove.push({ path: f.path, state: 'edited', tracked: f.tracked });
  const sha = f.tracked ? pristineCommit(g.top, f.path, f.entry, g.env) : null;
  if (sha === null) {
    plan.refusals.push(refusal(`${g.show(f.path)} is edited and no commit here holds groundwork's copy to compare it with`,
      'restore the copy from groundwork 1.0.0 or earlier, or port the edit to node with Claude first'));
    return;
  }
  const [plus, minus] = numstat(g.top, sha, f.path, g.env);
  const short = decoded(git(g.top, g.env, ['rev-parse', '--verify', SHORT, sha]).stdout);
  const command = diffCommand(g.key, short, f.path);
  plan.carry.push(`${f.path}: +${plus} -${minus} against ${short}; `
    + `${command === null ? 'read its diff from that commit to HEAD' : `read it with: ${command}`}`);
  const edit = command ?? `its diff from ${short} to HEAD`;
  carries.push(`${f.path}: carry the edit (${edit}) into ${nodePathOf(f.entry)}`);
}

// What happens to each legacy copy but the hook and the runbook: a pristine one removed, or replaced where a bundle
// places a file at its path; an edited script carried; an edited ui-tokens unit or map kept; a foreign one left.
function copiesOf(plan, g, edited, destinations) {
  const carries = [];
  const foreign = [];
  for (const f of g.found) {
    if (f.entry.project === RUNBOOK) continue;
    if (f.state === 'foreign') {
      foreign.push({ path: f.path, reason: FOREIGN });
    } else if (f.path === HOOK) {
      continue;
    } else if (unitOf(f.entry) === 'ui-tokens' && edited.has('ui-tokens')) {
      const why = f.state === 'edited' ? 'edited' : 'kept with the edited file of its unit';
      plan.keep.push({ path: f.path, reason: `${why}; ${UI_FIXES}` });
    } else if (f.state === 'edited') {
      if (f.path.endsWith('.sh')) editedScript(plan, g, f, carries);
      else plan.keep.push({ path: f.path, reason: SAME_FILE });
    } else if (!destinations.has(f.path)) {
      plan.remove.push({ path: f.path, state: 'pristine', tracked: f.tracked });
    } else if (!sameAsTemplate(g.top, f.path, destinations.get(f.path).from)) {
      plan.replace.push(f.path);
      plan.replaceBundles.add(destinations.get(f.path).bundle);
    }
  }
  plan.manual.unshift(...carries);
  plan.leave.unshift(...foreign);
}

const inTheWay = (g, rel) => refusal(`${g.show(rel)} exists and is not groundwork's 1.1.0 file`, IN_THE_WAY);

// Each bundle file but one a legacy copy sits at (a foreign copy where a bundle is placed again with --replace is
// judged here too, as that call would overwrite it): placed when absent; equal, seeded or .gitattributes left to
// place.mjs and the docs step; anything else is a user's file in the way. So is any other file where a shell-only
// shape writes its node script, or where the lists are written a scripts/check.json that is not groundwork's. A path
// that cannot be written is the way check's.
function placesOf(plan, g, destinations) {
  const copies = new Map(g.found.map((f) => [f.path, f.state]));
  for (const [rel, { bundle, from }] of destinations) {
    const judged = copies.has(rel) && (copies.get(rel) !== 'foreign' || !plan.replaceBundles.has(bundle));
    if (judged || wayOf(g.top, rel) !== null) continue;
    const st = lstatOf(abs(g.top, rel));
    if (st === null) {
      plan.place.push(rel);
    } else if (!SEEDED.has(rel) && rel !== ATTRIBUTES && !(st.isFile() && sameAsTemplate(g.top, rel, from))) {
      plan.refusals.push(inTheWay(g, rel));
    }
  }
  const lists = { path: CHECK_JSON, text: readText(path.join(TEMPLATES, CHECK_TEMPLATE)).text };
  for (const write of [...plan.writes, ...(Object.keys(plan.lists).length > 0 ? [lists] : [])]) {
    const st = wayOf(g.top, write.path) === null ? lstatOf(abs(g.top, write.path)) : null;
    if (st === null) continue;
    const have = st.isFile() ? readText(abs(g.top, write.path)) : null;
    if (have === null || have.bom || have.text !== write.text) plan.refusals.push(inTheWay(g, write.path));
  }
}

// The bundle files place.mjs writes: all but a seeded data file already there, which it keeps.
const placedOf = (top, destinations) => [...destinations.keys()]
  .filter((rel) => !SEEDED.has(rel) || lstatOf(abs(top, rel)) === null);

// The paths the move removes, in byte order.
const removedOf = (g) => sorted(new Set([...g.remove.map((r) => r.path), ...g.removes]));

// The files the move writes whole beyond the rewrites: the bundles' files, the shell-only shapes' scripts, the entry
// files and .gitattributes, none it removes. Those not there yet are the files it creates.
function writesOf(g) {
  const gone = new Set(removedOf(g));
  return [...placedOf(g.top, g.destinations), ...g.writes.map((w) => w.path), ...g.entryWrites,
    ...(g.attributes === null ? [] : [ATTRIBUTES])].filter((rel) => !gone.has(rel));
}

// The first folder on the way to rel that is a link, or null: git takes no path behind one.
function linkOnWay(top, rel) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const at = parts.slice(0, i).join('/');
    if (lstatOf(abs(top, at))?.isSymbolicLink() === true) return at;
  }
  return null;
}

// Each file the move creates and stages that git ignores here, and each link the move would create files behind (git
// takes no path behind a link, even one that stays in the project): git add refuses them after every write, so the
// plan does. The rule and the link stay the project's to change; a link the way check refused is left to it, and a
// path behind a link is not check-ignore's to judge.
function ignoredRefusals(plan, g) {
  const fresh = sorted(new Set(writesOf(plan).filter((rel) => lstatOf(abs(g.top, rel)) === null)));
  const links = new Set(fresh.filter((rel) => wayOf(g.top, rel) === null).map((rel) => linkOnWay(g.top, rel)));
  for (const at of sorted([...links].filter((l) => l !== null))) {
    plan.refusals.push(refusal(`${g.show(at)} is a link, and git cannot add the files the move creates behind it`,
      'make it a real folder (move or copy what it points to there), then run the move again'));
  }
  const created = fresh.filter((rel) => linkOnWay(g.top, rel) === null);
  if (created.length === 0) return;
  const r = git(g.top, g.env, ['check-ignore', '--', ...created], [0, 1]);
  for (const rel of linesOf(r.stdout).filter((l) => created.includes(l))) {
    plan.refusals.push(refusal(`${g.show(rel)} is ignored by git here`,
      'let git track it (a ! line after the rule that ignores it, committed), then run the move again'));
  }
}

// Each file the move or a manual item rewrites that cannot be written: apply would stop after its first change there.
function readOnlyRefusals(plan, g) {
  const rewritten = [...plan.hooks.map((h) => h.path), ...plan.replace, ...plan.entryWrites,
    ...(plan.attributes?.how === 'appended' ? [ATTRIBUTES] : []), ...plan.manual.flatMap(manualPaths(plan.quoted)),
    ...plan.docs.map((d) => d.path), ...(plan.settings === null ? [] : [SETTINGS]), ...plan.ci.map((c) => c.path)];
  for (const rel of sorted(new Set(rewritten))) {
    const file = abs(g.top, rel);
    if (wayOf(g.top, rel) !== null || lstatOf(file)?.isFile() !== true) continue;
    try {
      accessSync(file, fsConstants.W_OK);
    } catch {
      plan.refusals.push(refusal(`${g.show(rel)} is read-only`, 'make it writable, then run the move again'));
    }
  }
}

// Every path the move writes, removes or rewrites in the git, and every path a manual item has Claude write: never a
// file it keeps or leaves, but a hook it rewrites. A git whose main holds the move already touches only what its plan
// rewrites.
function touchedOf(plan, g, destinations) {
  const untouched = new Set([...plan.keep, ...plan.leave].map((item) => item.path));
  const always = plan.local ? [...(plan.settings === null ? [] : [SETTINGS]), ...(plan.attributes === null ? [] : [ATTRIBUTES])]
    : [...plan.entryWrites, ...ALWAYS];
  const paths = [...plan.remove.map((r) => r.path), ...plan.replace, ...placedOf(g.top, destinations), ...always,
    ...plan.writes.map((w) => w.path), ...plan.removes, ...g.refs.map((r) => r.file),
    ...plan.manual.flatMap(manualPaths(plan.quoted)), ...plan.docs.map((d) => d.path), ...plan.ci.map((c) => c.path)];
  return sorted(new Set([...paths.filter((rel) => !untouched.has(rel)), ...plan.hooks.map((h) => h.path)]));
}

// The tracked paths of the git with a change in the index or the work tree.
function changedPaths(top, env) {
  const r = git(top, env, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=no']);
  const records = r.stdout.toString('utf8').split('\0');
  const out = new Set();
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec.length < 4) continue;
    out.add(rec.slice(3));
    // A rename or copy names its source in the next record.
    if ('RC'.includes(rec[0]) || 'RC'.includes(rec[1])) i += 1;
  }
  return out;
}

// The refusals over the paths the move touches: a link or a file in the way, a doc that is not UTF-8, an uncommitted
// change, anything staged.
function touchRefusals(plan, g, touched) {
  const ways = new Set();
  for (const rel of touched) {
    const way = wayOf(g.top, rel);
    if (way === null || ways.has(way.at)) continue;
    ways.add(way.at);
    plan.refusals.push(way.kind === 'link'
      ? refusal(`${g.show(way.at)} is a link or lies behind one`, LINK)
      : inTheWay(g, way.at));
  }
  for (const rel of touched.filter((r) => r.endsWith('.md') && wayOf(g.top, r) === null)) {
    if (fileOf(g.top, rel)?.utf8 === false) plan.refusals.push(refusal(`${g.show(rel)} is not UTF-8; save it as UTF-8`));
  }
  const changed = changedPaths(g.top, g.env);
  for (const rel of touched.filter((r) => changed.has(r))) {
    plan.refusals.push(refusal(`${g.show(rel)} has uncommitted changes`, 'commit or discard them first'));
  }
  if (git(g.top, g.env, ['diff', '--cached', '--quiet'], [0, 1]).status === 1) {
    const where = g.key === '.' ? '' : ` in ${g.key}`;
    plan.refusals.push(refusal(`changes are staged${where}`, 'commit or unstage them first'));
  }
}

// core.hooksPath as this clone has it ('unset' when absent), or null when it already names <top>/.githooks.
function wireOf(top, env) {
  const r = git(top, env, ['config', '--local', '--get', 'core.hooksPath'], [0, 1]);
  const old = r.status === 0 ? decoded(r.stdout) : null;
  if (old !== null && samePath(path.resolve(top, old), path.join(top, '.githooks'))) return null;
  return old ?? 'unset';
}

/** @typedef {{path: string, state: 'pristine'|'edited', tracked: boolean}} Removal
 *  @typedef {{path: string, reason: string}} Note
 *  @typedef {{path: string, how: 'replaced'|'rewritten', n?: number, text?: string}} HookChange
 *  @typedef {{key: string, top: string, live: object | null, stopped: boolean, local: boolean,
 *    stems: {commands: Set<string>, docs: Set<string>},
 *    bundles: string[], replaceBundles: Set<string>, destinations: Map<string, {bundle: string, from: string}>,
 *    remove: Removal[], carry: string[], place: string[],
 *    replace: string[], keep: Note[], hooks: HookChange[], entry: string[], alias: string[], shellOnly: string[],
 *    manual: string[], leave: Note[], followUps: string[],
 *    lists: Record<string, unknown[]>, listFrom: Record<string, string>, infra: string | null,
 *    scripts: Record<string, unknown> | null, makefile: string | null,
 *    writes: {path: string, text: string}[], removes: string[], entryWrites: string[], gate: Record<string, string>,
 *    docs: {path: string, text: string, n: number, tracked: boolean}[],
 *    settings: {text: string, added: number, rewritten: number} | null,
 *    attributes: {how: 'created'} | {how: 'appended', text: string, n: number} | null,
 *    ci: {path: string, text: string, jobs: string[], runs: number}[], unread: Set<string>,
 *    quoted: Map<string, string>,
 *    scan: {foreign: Set<string>, map: object[], legacy: boolean} | null, wire: string | null, commit: boolean,
 *    refusals: {reason: string, todo: string[]}[]}} GitPlan
 *  key and top name the git; paths are relative to its top. live is the record of a move applied here and not
 *  committed, stopped set when that apply stopped before its end. local is set when the git's main and HEAD hold
 *  the move already (a teammate's clone that pulled it): its entry files and bundles came with main, so only its
 *  local files and its hook wiring are left and nothing is staged. bundles go to place.mjs, replaceBundles again with
 *  --replace; destinations are the files those bundles place; lists (each from the entry file listFrom names; infra
 *  the chain ci.yml typed), scripts, makefile, writes and removes are the entry files and shell-only shapes after the
 *  move, entryWrites the entry files it writes (package.json, the Makefile, scripts/check.json); hooks with text are
 *  rewritten to it. gate maps the typed gate commands to node; docs, settings, attributes
 *  and ci are the other files the move rewrites (text with LF line ends, written in each file's own style); unread
 *  holds the files the move could not read (their manual item names them whole); quoted maps each manual item quoting
 *  the user's line to that line's file, the one path the item names; scan is the reference scan's ctx, which apply
 *  runs again once the git is written. */

function emptyPlan(key, top, local = false) {
  return {
    key, top, live: null, stopped: false, local, stems: null, bundles: [], replaceBundles: new Set(), destinations: new Map(),
    remove: [], carry: [], place: [],
    replace: [], keep: [], hooks: [], entry: [], alias: [], shellOnly: [], manual: [], leave: [], followUps: [], lists: {},
    listFrom: {}, infra: null, scripts: null, makefile: null, writes: [], removes: [], entryWrites: [], gate: {}, docs: [],
    settings: null,
    attributes: null, ci: [], unread: new Set(), quoted: new Map(), scan: null, wire: null, commit: false, refusals: [],
  };
}

// A user's file elsewhere in the git that bears the name of a legacy script groundwork's own copy there has: no rule
// tells the calls of one from the other's, so it is renamed first.
function namesakeRefusals(g) {
  const stem = (f) => path.posix.basename(f.entry.project, '.sh');
  const copies = new Map(g.found.filter((f) => f.state !== 'foreign' && f.entry.project.endsWith('.sh'))
    .map((f) => [stem(f), f.path]));
  return g.found.filter((f) => f.state === 'foreign' && g.foreign.has(stem(f)) && copies.has(stem(f)))
    .map((f) => refusal(`${g.show(f.path)} shares its name with groundwork's ${g.show(copies.get(stem(f)))}`,
      'rename it, then run the move again'));
}

// The plan of a git that moves. A local one keeps the entry files and bundles its main brought: no list is made, no
// typed gate is rewritten in its docs, nothing is placed or committed.
function moveOf(g) {
  const plan = emptyPlan(g.key, g.top, g.local);
  plan.refusals.push(...namesakeRefusals(g));
  const { map, manifest, pattern, umbrella } = g.shared;
  plan.stems = stemsOf(g.found, g.foreign);
  plan.scan = { foreign: g.foreign, map, legacy: g.found.some((f) => f.entry.project.endsWith('.sh') && f.state !== 'foreign') };
  const edited = editedUnits(g.found);
  const umbrellaRoot = g.key === '.' && umbrella;
  if (!plan.local) entriesOf(plan, g.top, { stems: plan.stems.commands, gate: {}, lists: LISTS }, { pattern, umbrellaRoot });
  hooksOf(plan, g, plan.stems.commands);
  textsOf(plan, g, umbrellaRoot);
  if (!plan.local) plan.bundles = bundlesOf(g, { edited, umbrellaRoot, rgNone: callsRgNone(plan, g, plan.stems, map) });
  const destinations = destinationsOf(plan.bundles, manifest);
  plan.destinations = destinations;
  const hookBundle = umbrellaRoot ? 'hook-umbrella' : 'hook';
  if (plan.hooks.some((h) => h.path === HOOK && h.how === 'replaced')) plan.replaceBundles.add(hookBundle);
  copiesOf(plan, g, edited, destinations);
  placesOf(plan, g, destinations);
  touchRefusals(plan, g, touchedOf(plan, g, destinations));
  plan.wire = wireOf(g.top, g.env);
  plan.commit = !plan.local && g.found.some((f) => f.tracked && f.state !== 'foreign' && f.entry.project !== RUNBOOK);
  if (plan.commit) ignoredRefusals(plan, g);
  readOnlyRefusals(plan, g);
  return plan;
}

// The move commit the git's main holds (null for none) and whether what is checked out holds the move: that commit is
// in HEAD, or main holds none while HEAD holds one (a branch made from the moved origin/main before main took it).
function moveStateOf(top, env) {
  const move = moveCommitOf(top, env);
  if (move === null) return { move, local: moveCommitOf(top, env, 'HEAD') !== null };
  return { move, local: git(top, env, ['merge-base', '--is-ancestor', move, 'HEAD'], [0, 1, 128]).status === 0 };
}

// A git whose main holds the move while what is checked out does not: the legacy files there came with that branch,
// which takes main in (or main is checked out) before anything moves. A folder no quoting makes safe gets words.
function behindRefusal(key) {
  const where = key === '.' ? '' : ` in ${key}`;
  const reason = `HEAD${where} predates the move main already holds`;
  if (!typable(key)) return refusal(reason, `merge main into the branch checked out${where}, or check out main there`);
  const at = key === '.' ? 'git' : `git -C ${arg(key)}`;
  return refusal(reason, `merge main into it: ${at} merge --no-edit main`, `or check out main: ${at} checkout main`);
}

// A git with no move of its own beside gits that move: when it holds the hook script and core.hooksPath does not name
// its .githooks, a local plan that only wires it (an unset path alone is no move: the gate wires a fresh clone).
function wireOnly(key, top, env) {
  if (statOf(abs(top, HOOKS_SCRIPT))?.isFile() !== true) return [];
  const wire = wireOf(top, env);
  return wire === null ? [] : [{ ...emptyPlan(key, top, true), wire }];
}

/** Every git's plan and every refusal, for plan to print and apply to carry out. gits: each git that moves or holds
 *  a live record and, once one does, each other git it only wires (wireOnly), code gits in byte order and then '.';
 *  refusals: what stops the move, empty when it may go. A git that would move while its main holds the move and HEAD
 *  does not refuses (behindRefusal); one whose HEAD holds it is local (moveStateOf) unless git tracks a legacy script
 *  there again (a reverted move), which moves whole. In a checkout that moved off the
 *  legacy trunk, what that trunk left refuses even when no git moves, and a live trunk lock refuses only beside other
 *  work. applied (apply's own reading) gives each git's record whose head is HEAD and whether its apply reached its
 *  end; that record is then live whatever the index holds.
 *  @param {{root: string, env: NodeJS.ProcessEnv, linked: string | null}} project
 *  @param {{applied?: Map<string, {record: object, done: boolean}>}} [options]
 *  @returns {{refusals: {reason: string, todo: string[]}[], gits: GitPlan[]}} */
export function planOf({ root, env, linked }, { applied } = {}) {
  if (linked !== null) {
    const reason = `run the move from the main checkout (${slash(linked)})`;
    return { refusals: [refusal(reason, 'open a session there and type /groundwork:new')], gits: [] };
  }
  const shared = {
    table: loadTable(), map: loadLineMap(), manifest: JSON.parse(readText(MANIFEST).text), pattern: loadDbPushPattern(),
    umbrella: hasRepoMap(root),
  };
  const readable = readableGits(root, env);
  const order = [...readable.slice(1), readable[0]];
  const sides = legacySidesOf(root, readable, detect(root, shared.table, env), env);
  // Each code git this run moves, with its typed gates: the root, planned last, rewrites their Repo map rows.
  const moved = new Map();
  const planned = order.flatMap(({ key, top }) => {
    const live = applied === undefined ? liveRecordOf(top, env) : applied.get(key) ?? null;
    if (live !== null) {
      return [{ ...emptyPlan(key, top, moveStateOf(top, env).local), live: live.record, stopped: !live.done }];
    }
    const facts = legacyOf(top, shared, env);
    const show = (rel) => (key === '.' ? rel : `${key}/${rel}`);
    if (!facts.moves) return [];
    // Local only when what is checked out holds the move: a branch from before it still has the legacy files. A move
    // that git tracks legacy scripts after (its commit reverted) is made again whole, as a moved main tracks none.
    const { move, local } = moveStateOf(top, env);
    if (move !== null && !local) return [{ ...emptyPlan(key, top), refusals: [behindRefusal(key)] }];
    const reverted = facts.found.some((f) => f.tracked && f.state !== 'foreign' && f.entry.project.endsWith('.sh'));
    const plan = moveOf({ key, top, env, shared, show, moved, local: local && !reverted, ...facts });
    if (key !== '.') moved.set(key, plan.gate);
    return [plan];
  });
  const byKey = new Map(planned.map((g) => [g.key, g]));
  const gits = planned.length === 0 ? planned
    : order.flatMap(({ key, top }) => (byKey.has(key) ? [byKey.get(key)] : wireOnly(key, top, env)));
  const left = sides === null ? null : movedRefusals(root, sides, shared.umbrella, env);
  if (gits.length === 0 && (left === null || left.length === 0)) return { refusals: [], gits };
  const trunk = left === null ? sideRefusals(root, readable, env) : [...left, ...lockRefusals(root)];
  const refusals = [...(gits.length === 0 ? [] : toolRefusals(root)), ...trunk, ...gits.flatMap((g) => g.refusals)];
  return { refusals, gits };
}

// A git's block of the plan, in the order the move does it.
function blockOf(plan) {
  const out = [`git ${plan.key}`];
  if (plan.live !== null) {
    return [...out, plan.stopped ? stoppedLine(plan.live.head)
      : `  applied, not committed (record ${shortOf(plan.live.head)}): commit it as printed by apply, or run undo`];
  }
  const add = (word, items) => out.push(...items.map((item) => `  ${word} ${item}`));
  const seen = new Set();
  add('remove', plan.remove.map((r) => `${r.path} ${r.state}`));
  add('carry', plan.carry);
  add('place', plan.place);
  add('replace', plan.replace);
  add('keep', plan.keep.map((k) => `${k.path}: ${k.reason}`));
  const how = (h) => (h.how === 'replaced' ? 'replaced' : `legacy calls rewritten (${h.n} lines)`);
  add('hook', plan.hooks.map((h) => `${h.path}: ${how(h)}`));
  add('entry', plan.entry);
  add('alias', plan.alias);
  add('q9', plan.shellOnly);
  add('docs', plan.docs.filter((d) => d.tracked).map((d) => `${d.path}: ${d.n} lines`));
  add('local', plan.docs.filter((d) => !d.tracked).map((d) => `${d.path}: ${d.n} lines (not in git)`));
  if (plan.settings !== null) {
    const { added, rewritten } = plan.settings;
    out.push(`  settings ${SETTINGS}: +${added} PowerShell rules, ${rewritten} allow rules rewritten`);
  }
  if (plan.attributes !== null) {
    out.push(`  attributes ${ATTRIBUTES}: ${plan.attributes.how === 'created' ? 'created' : `+${plan.attributes.n} lines`}`);
  }
  const jobs = (c) => (c.jobs.length === 0 ? 'none' : c.jobs.join(', '));
  add('ci', plan.ci.map((c) => `${c.path}: setup-node in ${jobs(c)}, ${c.runs} run lines`));
  add('manual', plan.manual);
  add('leave', plan.leave.filter((l) => !seen.has(l.path) && seen.add(l.path)).map((l) => `${l.path}: ${l.reason}`));
  add('follow-up', plan.followUps);
  if (plan.wire !== null) out.push(`  wire core.hooksPath: ${plan.wire} -> .githooks`);
  out.push(`  ${plan.commit ? `commit: ${SUBJECT}` : plan.local ? LOCAL_ONLY : NONE}`);
  return out;
}

/** plan's exit code and stdout lines: the refusals and the line to type the command again (1), nothing to move (0),
 *  or each git's block, the old-gate line and the count (0).
 *  @param {{refusals: {reason: string, todo: string[]}[], gits: GitPlan[]}} planned
 *  @returns {{code: number, lines: string[]}} */
export function planLines({ refusals, gits }) {
  if (refusals.length > 0) {
    return { code: 1, lines: [...refusals.flatMap((r) => [`Refused: ${r.reason}`, ...r.todo.map((l) => `  ${l}`)]), THEN] };
  }
  if (gits.length === 0) return { code: 0, lines: ['migrate: nothing to move'] };
  const manual = gits.reduce((n, g) => n + (g.live === null ? g.manual.length : 0), 0);
  return {
    code: 0,
    lines: [PLAN_HEAD, ...gits.flatMap(blockOf), `old-gate: ${oldGate()}`,
      `migrate: ${gits.length} gits to move, ${manual} manual items`],
  };
}

// ---- the record of a move

const say = (lines) => {
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
};

const linesOf = (bytes) => bytes.toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
const firstOf = (bytes) => {
  const [line] = linesOf(bytes);
  return line === undefined ? '' : `: ${line}`;
};
const shortOf = (head) => (head === null ? 'none' : head.slice(0, 7));
// The line of a git whose last apply stopped part way: its record is there, its message file is not.
const stoppedLine = (head) => `  stopped before the end (record ${shortOf(head)}); run undo to start over`;

// The record written whole, then renamed over the last one, so a run killed while it writes leaves that one intact.
function saveRecord(files, record) {
  writeText(files.tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(files.tmp, files.record);
}

// The message goes first: a record left without it reads as a move that stopped part way, never as one finished.
const dropFiles = (files) => [files.message, files.tmp, files.record].forEach((file) => rmSync(file, { force: true }));

// The line of a git whose apply or undo stopped on err.
const failLine = (key, err) => `migrate: ${key}: ${err instanceof SetupError ? err.message : err?.stack ?? err}\n`;

const isBlob = (v) => typeof v === 'string' && SHA.test(v);
const isEntry = (e, absent) => isObject(e) && safeRel(e.path)
  && (isBlob(e.blob) ? FILE_MODES.has(e.mode) : absent && e.blob === null && e.mode === null);
const allOf = (list, ok) => Array.isArray(list) && list.every(ok);
const isConfig = (c) => isObject(c) && c.key === 'core.hooksPath' && (c.old === null || typeof c.old === 'string');

function isRecord(r) {
  return r !== null && r.version === 1 && (r.head === null || isBlob(r.head)) && allOf(r.created, safeRel)
    && allOf(r.removed, (e) => isEntry(e, false)) && allOf(r.touched, (e) => isEntry(e, true))
    && allOf(r.config, isConfig) && allOf(r.manual, (m) => typeof m === 'string');
}

// The record at file, or null when there is none. Its paths and blobs are what undo writes, so one this tool did not
// write stops apply and undo.
function readRecord(file) {
  const text = orNull(() => readFileSync(file, 'utf8'));
  if (text === null) return null;
  const record = jsonObject(text);
  if (!isRecord(record)) throw new SetupError(`${slash(file)} is no record this tool wrote; move it away, then run again`);
  return record;
}

const zList = (bytes) => bytes.toString('utf8').split('\0').filter((p) => p !== '');

// The index mode of each path git tracks among rels.
function indexModes(top, env, rels) {
  const modes = new Map();
  if (rels.length === 0) return modes;
  for (const rec of zList(git(top, env, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...rels]).stdout)) {
    const m = /^([0-7]{6}) [0-9a-f]+ [0-3]\t(.+)$/s.exec(rec);
    if (m !== null) modes.set(m[2], m[1]);
  }
  return modes;
}

// The blob of each file's bytes as they are on disk (no filter, so no line-end change); stored when store is set.
function hashPaths(top, env, rels, store) {
  if (rels.length === 0) return new Map();
  const r = git(top, env, ['hash-object', ...(store ? ['-w'] : []), '--no-filters', '--', ...rels]);
  const shas = linesOf(r.stdout);
  if (shas.length !== rels.length || !shas.every(isBlob)) throw new SetupError('git hash-object gave no blob for some file');
  return new Map(rels.map((rel, i) => [rel, shas[i]]));
}

const diskMode = (file) => (!isWin && (statSync(file).mode & 0o111) !== 0 ? '100755' : '100644');

// A path's record entry: the blob of its bytes and its mode (the index mode when git tracks it, else the disk exec
// bit), or neither when it has no blob (it is absent).
function entryOf(top, rel, blobs, tracked) {
  if (!blobs.has(rel)) return { path: rel, blob: null, mode: null };
  const mode = FILE_MODES.has(tracked.get(rel)) ? tracked.get(rel) : diskMode(abs(top, rel));
  return { path: rel, blob: blobs.get(rel), mode };
}

// The record of a git's move, taken before its first change: the files it creates, the files it removes and every
// other file it may change (each with the blob of its bytes on disk and its mode: the index mode when tracked, else
// the disk exec bit; a path a manual item names that is absent has none), and core.hooksPath as this clone has it.
// tracked gives the index mode of each recorded path git tracked before the move.
function recordFor(g, env) {
  const exists = (rel) => lstatOf(abs(g.top, rel)) !== null;
  const removed = removedOf(g);
  const gone = new Set(removed);
  const writes = writesOf(g);
  const created = sorted(new Set(writes.filter((rel) => !exists(rel))));
  const made = new Set(created);
  const rewritten = [...g.hooks.map((h) => h.path), ...writes, ...g.manual.flatMap(manualPaths(g.quoted)),
    ...g.docs.map((d) => d.path), ...(g.settings === null ? [] : [SETTINGS]), ...g.ci.map((c) => c.path)];
  const touched = sorted(new Set(rewritten.filter((rel) => !gone.has(rel) && !made.has(rel)
    && lstatOf(abs(g.top, rel))?.isFile() !== false)));
  const tracked = indexModes(g.top, env, [...removed, ...touched]);
  const blobs = hashPaths(g.top, env, [...removed, ...touched.filter(exists)], true);
  const entry = (rel) => entryOf(g.top, rel, blobs, tracked);
  const old = git(g.top, env, ['config', '--local', '--get', 'core.hooksPath'], [0, 1]);
  const record = {
    version: 1, head: headShaOf(g.top, env), created, removed: removed.map(entry), touched: touched.map(entry),
    config: [{ key: 'core.hooksPath', old: old.status === 0 ? decoded(old.stdout) : null }], manual: [...g.manual],
  };
  return { record, tracked };
}

// Each of rels the record does not hold yet added to its touched paths as recordFor adds them, so undo takes back
// what Claude writes and stages for a manual item the move made after the record was taken; a path undo could not
// write (a folder, a link or behind one) is left out. tracked gains the index modes found.
function holdPaths(g, env, record, tracked, rels) {
  const held = new Set([...record.created, ...record.removed.map((e) => e.path), ...record.touched.map((e) => e.path)]);
  const add = sorted(new Set(rels.filter((rel) => safeRel(rel) && !held.has(rel) && wayOf(g.top, rel) === null
    && insideTop(g.top, abs(g.top, rel)) && lstatOf(abs(g.top, rel))?.isFile() !== false)));
  if (add.length === 0) return;
  for (const [rel, mode] of indexModes(g.top, env, add)) tracked.set(rel, mode);
  const blobs = hashPaths(g.top, env, add.filter((rel) => lstatOf(abs(g.top, rel)) !== null), true);
  record.touched = [...record.touched, ...add.map((rel) => entryOf(g.top, rel, blobs, tracked))]
    .sort((a, b) => byteCompare(a.path, b.path));
}

// ---- apply

// The file at rel once nothing on its way is a link or a file where a folder must be; otherwise nothing is written.
function writable(top, rel) {
  const file = abs(top, rel);
  if (wayOf(top, rel) !== null || !insideTop(top, file)) {
    throw new SetupError(`${rel} is a link, lies behind one or has a file where a folder must be; nothing was written`);
  }
  return file;
}

// text over the file at rel in that file's own style (BOM, line ends); a new file is UTF-8, LF, no BOM.
function writeKept(top, rel, text) {
  const file = writable(top, rel);
  const style = lstatOf(file) === null ? {} : readText(file);
  if (style.text !== text) writeText(file, text, { bom: style.bom, eol: style.eol });
}

// Each path removed: through git rm when git tracks it and the move is staged, else from disk only.
function removePaths(g, env, rels, tracked) {
  const viaGit = g.commit ? rels.filter((rel) => tracked.has(rel)) : [];
  if (viaGit.length > 0) git(g.top, env, ['--literal-pathspecs', 'rm', '-q', '--', ...viaGit]);
  for (const rel of rels.filter((r) => !viaGit.includes(r))) rmSync(writable(g.top, rel), { force: true });
}

// place.mjs with args from the git's top, so its paths are relative to that top: each path with its word.
function placeRun(g, env, args) {
  const r = capture('node', [PLACE, ...args, '--to', g.top], { cwd: g.top, env, trusted: true });
  if (r.status !== 0 && r.status !== 1) {
    throw new SetupError(`place.mjs ${args.join(' ')} failed (exit ${r.status})${firstOf(r.stderr)}`);
  }
  const words = new Map();
  for (const line of linesOf(r.stdout)) {
    // Where the move stages, plan refused each file it creates that git ignores; nothing else placed is staged.
    if (line.startsWith('ignored ')) continue;
    const m = /^(placed|same|replaced|kept) (.+?)(?: \(differs\))?$/.exec(line);
    if (m === null) throw new SetupError(`place.mjs printed an unknown line: ${line}`);
    words.set(m[2], m[1]);
  }
  return words;
}

// The bundles placed, then those holding a pristine file at a path they place again with --replace. A file left
// kept after both must be one the move keeps: a seeded data file, a file it keeps or leaves, or a hook it rewrites.
function placeBundles(g, env, record, save) {
  if (g.bundles.length === 0) return;
  const words = placeRun(g, env, g.bundles);
  const again = g.bundles.filter((name) => g.replaceBundles.has(name));
  if (again.length > 0) for (const [rel, word] of placeRun(g, env, [...again, '--replace'])) words.set(rel, word);
  const mayKeep = new Set([...SEEDED, ...g.keep.map((k) => k.path), ...g.leave.map((l) => l.path),
    ...g.hooks.filter((h) => h.text !== undefined).map((h) => h.path)]);
  const touched = new Set(record.touched.map((e) => e.path));
  for (const [rel, word] of words) {
    if (word === 'kept' && !mayKeep.has(rel)) throw new SetupError(`place.mjs kept ${rel}, a file the move must place`);
    if (word === 'replaced' && !touched.has(rel)) {
      throw new SetupError(`place.mjs replaced ${rel}, which the record does not hold`);
    }
    if (word === 'placed' && !record.created.includes(rel)) {
      record.created.push(rel);
      save();
    }
  }
}

// The lists as scripts/check.json will hold them load in the gate runner.
function checkLists(text) {
  try {
    const lists = parseLists(text, CHECK_JSON);
    for (const name of Object.keys(lists)) expandList(lists, name);
  } catch (err) {
    throw new SetupError(`the lists made for ${CHECK_JSON} do not load: ${err.message}`);
  }
}

// The script a step runs by its path, or null: node's first argument, a shell's first one after the options that
// leave its script to run as it is, or the program itself when it is a .sh file.
function scriptOf([program, ...args]) {
  const shell = program === 'bash' || program === 'sh';
  const first = shell ? args.find((a) => typeof a !== 'string' || !/^-[euxv]+$/.test(a)) : args[0];
  if (program === 'node' || shell) return typeof first === 'string' && !first.startsWith('-') ? first : null;
  return typeof program === 'string' && program.endsWith('.sh') ? program : null;
}

// What a step runs that is not there, with the file that would hold it (relative to the top): a script the git lacks
// (that script), or a package script package.json lacks (package.json); or null.
function missingOf(step, top, scripts) {
  const run = Array.isArray(step.run) ? step.run : [];
  const script = scriptOf(run);
  if (script !== null) {
    const file = path.resolve(top, script);
    if (statOf(file)?.isFile() === true) return null;
    return { what: `${script}, which this git does not have`, rel: path.relative(top, file).split(path.sep).join('/') };
  }
  const [program, first, second] = run;
  if ((program !== 'pnpm' && program !== 'npm') || first !== 'run' || typeof second !== 'string') return null;
  return Object.hasOwn(scripts, second) && typeof scripts[second] === 'string'
    ? null : { what: `${program} run ${second}, but package.json has no ${second} script`, rel: 'package.json' };
}

// Each list step running something the git does not have: its manual item and the file it names.
function missingSteps(g) {
  const scripts = isObject(g.scripts) ? g.scripts : {};
  return Object.entries(g.lists).flatMap(([list, entries]) => entries.flatMap((step) => {
    const missing = isObject(step) ? missingOf(step, g.top, scripts) : null;
    if (missing === null) return [];
    const item = `${CHECK_JSON} "${list}": step ${step.name} runs ${missing.what}; fix the step by hand`;
    return [{ item, rel: missing.rel }];
  }));
}

// package.json with the scripts after the move, in its own indent, BOM and line ends; nothing when no script changed.
function writePackage(g) {
  const file = writable(g.top, 'package.json');
  const read = readText(file);
  const doc = JSON.parse(read.text);
  if (changedScripts(doc.scripts, g.scripts).length === 0) return;
  doc.scripts = g.scripts;
  const indent = /^([ \t]+)\S/m.exec(read.text)?.[1] ?? 2;
  writeText(file, `${JSON.stringify(doc, null, indent)}${read.text.endsWith('\n') ? '\n' : ''}`, read);
}

// The entry files after the move: scripts/check.json (checked to load unless a list is still a manual item), the
// aliases or recipes, the shell-only shapes' files. Returns each step that runs what is not there (missingSteps).
function writeEntries(g, env, tracked) {
  if (Object.keys(g.lists).length > 0) {
    const text = `${JSON.stringify(g.lists, null, 2)}\n`;
    if (!g.manual.some((item) => ENTRY_ITEM.test(item))) checkLists(text);
    writeText(writable(g.top, CHECK_JSON), text);
  }
  if (g.scripts !== null) writePackage(g);
  if (g.makefile !== null) writeKept(g.top, 'Makefile', g.makefile);
  for (const w of g.writes) if (lstatOf(writable(g.top, w.path)) === null) writeText(abs(g.top, w.path), w.text);
  removePaths(g, env, g.removes, tracked);
  // Once every entry file is written, so a step running a file the move wrote finds it.
  return missingSteps(g);
}

// The docs, the settings, .gitattributes and the workflows after the move, each in its own style (BOM, line ends); a
// .gitattributes the git lacks is placed.
function writeTexts(g, env) {
  for (const d of g.docs) writeKept(g.top, d.path, d.text);
  if (g.settings !== null) writeKept(g.top, SETTINGS, g.settings.text);
  if (g.attributes?.how === 'created') {
    const word = placeRun(g, env, ['gitattributes']).get(ATTRIBUTES);
    if (word !== 'placed' && word !== 'same') throw new SetupError(`place.mjs did not place ${ATTRIBUTES} (${word ?? 'no line'})`);
  } else if (g.attributes?.how === 'appended') {
    writeKept(g.top, ATTRIBUTES, g.attributes.text);
  }
  for (const c of g.ci) writeKept(g.top, c.path, c.text);
}

// Stages the files the move created and the changed paths git tracked (git rm staged the removals), unless no legacy
// file was committed here: then nothing. Returns whether the move is staged.
function stageMove(g, env, record, tracked) {
  if (!g.commit) return false;
  const paths = [...record.created, ...record.touched.map((e) => e.path).filter((rel) => tracked.has(rel))]
    .filter((rel) => lstatOf(abs(g.top, rel)) !== null);
  if (paths.length > 0) git(g.top, env, ['--literal-pathspecs', 'add', '--', ...paths]);
  return true;
}

// A line per path the move changed: created, removed, changed (git tracks it) or local (it does not); then a line per
// hook whose legacy calls were rewritten, as plan prints it.
function pathLines(g, env, record, tracked) {
  const exists = (rel) => lstatOf(abs(g.top, rel)) !== null;
  const now = hashPaths(g.top, env, record.touched.map((e) => e.path).filter(exists), false);
  const changed = record.touched.filter((e) => (now.get(e.path) ?? null) !== e.blob).map((e) => e.path);
  return [
    ...record.created.filter(exists).map((rel) => `  created ${rel}`),
    ...record.removed.map((e) => `  removed ${e.path}`),
    ...changed.map((rel) => `  ${tracked.has(rel) ? 'changed' : 'local'} ${rel}`),
    ...g.hooks.filter((h) => h.text !== undefined).map((h) => `  hook ${h.path}: legacy calls rewritten (${h.n} lines)`),
  ];
}

// node scripts/hooks.mjs from the git's top (--no-stage when the move is not staged), its lines indented; anything
// but its ok stops the move.
function runHooks(g, env, staged, lines) {
  const args = [abs(g.top, HOOKS_SCRIPT), ...(staged ? [] : ['--no-stage'])];
  const r = capture('node', args, { cwd: g.top, env, trusted: true });
  lines.push(...linesOf(r.stdout).map((line) => `  ${line}`));
  if (r.status !== 0) {
    throw new SetupError(`node ${HOOKS_SCRIPT} stopped the move (exit ${r.status})${firstOf(r.stderr)}; run undo`);
  }
}

// The commit message: the subject, then what was carried from the version the project's CLAUDE.md names.
function messageOf(g, record) {
  const claude = fileOf(g.top, 'CLAUDE.md');
  const rev = (claude?.utf8 ? /This skeleton is from `([^`\n]+)`/.exec(claude.text)?.[1] : undefined) ?? NO_REV;
  const parts = [
    ['scripts', record.created.length > 0 || record.removed.length > 0 || g.replace.length > 0],
    ['entry', Object.keys(g.lists).length > 0 || g.alias.length > 0 || g.shellOnly.length > 0],
    ['hook', g.hooks.length > 0],
    ['docs', g.docs.some((d) => d.tracked)],
    ['settings twins', g.settings !== null],
    ['.gitattributes', g.attributes !== null],
    ['ci', g.ci.length > 0],
  ].filter(([, on]) => on).map(([name]) => name);
  const edited = g.remove.filter((r) => r.state === 'edited').map((r) => `Edited scripts carried: ${r.path}`);
  const seen = new Set();
  const left = g.leave.filter((l) => !seen.has(l.path) && seen.add(l.path))
    .map((l) => `User scripts left alone: ${l.path} (${LEFT.get(l.reason) ?? l.reason})`);
  const carried = parts.length > 0 ? parts.join(', ') : 'the hook wiring';
  return [SUBJECT, '', `Carried from ${rev} to groundwork 1.1.0: ${carried}.`,
    ...(edited.length > 0 ? edited : ['Edited scripts carried: none']),
    ...(left.length > 0 ? left : ['User scripts left alone: none']),
    `Other changes since ${rev} are not carried; read groundwork's CHANGELOG at ${CHANGELOG_URL}.`, ''].join('\n');
}

// The commit to run: a command when its words can be typed in every shell, else the same in words.
function commitLine(top, message, staged, local) {
  if (!staged) return `  ${local ? NOTHING_STAGED_LOCAL : NOTHING_STAGED}`;
  const [dir, file] = [slash(top), slash(message)];
  return typable(dir, file)
    ? `  commit: git -C ${arg(dir)} commit -F ${arg(file)}`
    : `  commit: commit what is staged in this git with the message file ${MOVE_MESSAGE} in its git folder`;
}

// One git's move, its lines added to lines: the record first (a message an earlier run left dropped before it, so
// a stop reads as one), then every change in order. Returns its manual count.
function moveGit(g, env, lines) {
  const files = moveFilesOf(g.top, env);
  const { record, tracked } = recordFor(g, env);
  const save = () => saveRecord(files, record);
  rmSync(files.message, { force: true });
  save();
  removePaths(g, env, g.remove.map((r) => r.path), tracked);
  placeBundles(g, env, record, save);
  for (const h of g.hooks) if (h.text !== undefined) writeKept(g.top, h.path, h.text);
  const missing = writeEntries(g, env, tracked);
  writeTexts(g, env);
  const items = missing.map((m) => m.item);
  // A git that is only wired has no reference scan.
  const left = g.scan === null ? [] : leftovers(g, env, [...record.manual, ...items]);
  record.manual.push(...items, ...left);
  const named = manualPaths(g.quoted);
  holdPaths(g, env, record, tracked, [...missing.flatMap((m) => [m.rel, ...named(m.item)]), ...left.flatMap(named)]);
  save();
  const staged = stageMove(g, env, record, tracked);
  lines.push(...pathLines(g, env, record, tracked), ...record.manual.map((item) => `  manual ${item}`));
  runHooks(g, env, staged, lines);
  writeText(files.message, messageOf(g, record));
  lines.push(commitLine(g.top, files.message, staged, g.local));
  return record.manual.length;
}

// A git whose move was applied to its end and not committed: nothing changes; its manual items and commit line are
// printed again.
function repeatGit(g, env, lines) {
  const staged = git(g.top, env, ['diff', '--cached', '--quiet'], [0, 1]).status === 1;
  lines.push(`  already applied (record ${shortOf(g.live.head)}); run undo to start over`,
    ...g.live.manual.map((item) => `  manual ${item}`), commitLine(g.top, moveFilesOf(g.top, env).message, staged, g.local));
  return g.live.manual.length;
}

// Each git's record whose head is HEAD, with done set when its apply reached its end (the message file, written
// last, is there); a record whose head is not (its move was committed) is dropped.
function appliedOf({ root, env, linked }) {
  const applied = new Map();
  if (linked !== null) return applied;
  for (const { key, top } of readableGits(root, env)) {
    const files = moveFilesOf(top, env);
    const record = readRecord(files.record);
    if (record === null) continue;
    if (record.head === headShaOf(top, env)) applied.set(key, { record, done: lstatOf(files.message) !== null });
    else dropFiles(files);
  }
  return applied;
}

// apply: every git's plan and refusals first, then each git moved in plan order. 0 none left, 1 manual items, 2 a
// refusal or an error (the git's lines so far, then the error, and nothing more). A git whose last apply stopped part
// way stops apply before any change: only undo starts it over.
function applyMode(project) {
  const planned = planOf(project, { applied: appliedOf(project) });
  const stopped = planned.gits.filter((g) => g.stopped);
  if (stopped.length > 0) {
    say(stopped.flatMap((g) => [`git ${g.key}`, stoppedLine(g.live.head)]));
    for (const g of stopped) process.stderr.write(`migrate: ${g.key}: the last apply stopped part way; run undo\n`);
    return 2;
  }
  const pending = planned.gits.filter((g) => g.live === null);
  if (planned.refusals.length > 0 && (pending.length > 0 || planned.gits.length === 0)) {
    say(planLines({ refusals: planned.refusals, gits: [] }).lines);
    return 2;
  }
  if (planned.gits.length === 0) {
    say(['migrate: nothing to move']);
    return 0;
  }
  let manual = 0;
  for (const g of planned.gits) {
    const lines = [`git ${g.key}`];
    try {
      manual += g.live === null ? moveGit(g, project.env, lines) : repeatGit(g, project.env, lines);
    } catch (err) {
      say(lines);
      process.stderr.write(failLine(g.key, err));
      return 2;
    }
    say(lines);
  }
  say([`migrate: applied in ${planned.gits.length} gits; ${manual} manual items`]);
  return manual > 0 ? 1 : 0;
}

// ---- undo

// A recorded path back from its blob with its mode (on POSIX); one recorded absent is deleted. A file that holds
// those bytes already is not written again, so one made read-only since stops nothing.
function restorePath(top, env, entry) {
  const file = writable(top, entry.path);
  if (entry.blob === null) {
    if (lstatOf(file) !== null) rmSync(file);
    return;
  }
  const bytes = git(top, env, ['cat-file', 'blob', entry.blob]).stdout;
  const st = lstatOf(file);
  if (st === null || !st.isFile() || !readFileSync(file).equals(bytes)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  if (isWin) return;
  const { mode } = statSync(file);
  const want = entry.mode === '100755' ? mode | 0o111 : mode & ~0o111;
  if ((want & 0o7777) !== (mode & 0o7777)) chmodSync(file, want & 0o7777);
}

// The folders of rel the move made, removed bottom-up while empty; the top stays.
function pruneFolders(top, rel) {
  const parts = rel.split('/').slice(0, -1);
  for (let i = parts.length; i > 0; i -= 1) {
    const dir = abs(top, parts.slice(0, i).join('/'));
    if (lstatOf(dir)?.isDirectory() !== true || direntsOf(dir).length > 0) return;
    rmdirSync(dir);
  }
}

// The index entries of every recorded path back to HEAD's (none for a path HEAD does not hold).
function resetIndex(top, env, record) {
  const recorded = [...record.created, ...record.removed.map((e) => e.path), ...record.touched.map((e) => e.path)];
  if (recorded.length === 0) return;
  const inIndex = zList(git(top, env, ['--literal-pathspecs', 'ls-files', '-z', '--', ...recorded]).stdout);
  const inHead = record.head === null ? [] : zList(git(top, env,
    ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--name-only', record.head, '--', ...recorded]).stdout);
  const paths = sorted(new Set([...inIndex, ...inHead]));
  if (paths.length === 0) return;
  git(top, env, record.head === null
    ? ['--literal-pathspecs', 'rm', '-q', '--cached', '--', ...paths]
    : ['--literal-pathspecs', 'reset', '-q', record.head, '--', ...paths]);
}

// One git back to where its record found it, or the record dropped when its move was committed; null when the git
// has no record.
function undoGit(key, top, env) {
  const files = moveFilesOf(top, env);
  const record = readRecord(files.record);
  if (record === null) return null;
  const head = headShaOf(top, env);
  if (record.head !== head) {
    dropFiles(files);
    return `migrate: ${key} was committed (${shortOf(head)}); nothing to undo`;
  }
  // An undo that stops part way leaves the record alone, so the git reads as a move to start over.
  rmSync(files.message, { force: true });
  const restored = [...record.touched, ...record.removed];
  const first = restored.filter((e) => e.path === ATTRIBUTES);
  for (const entry of [...first, ...restored.filter((e) => e.path !== ATTRIBUTES)]) restorePath(top, env, entry);
  let gone = 0;
  for (const rel of record.created) {
    const file = writable(top, rel);
    if (lstatOf(file) === null) continue;
    rmSync(file);
    gone += 1;
  }
  for (const rel of record.created) pruneFolders(top, rel);
  resetIndex(top, env, record);
  for (const { key: name, old } of record.config) {
    // Exit 5: the key is already unset.
    if (old === null) git(top, env, ['config', '--local', '--unset', name], [0, 5]);
    else git(top, env, ['config', '--local', '--', name, old]);
  }
  dropFiles(files);
  return `undone ${key}: ${restored.length} paths restored, ${gone} created files removed`;
}

// undo: every git with a record, from the main checkout, in plan order (code gits, then the root). 0 restored or
// nothing to undo, 2 an error.
function undoMode({ root, env, linked }) {
  if (linked !== null) throw new SetupError(`run undo from the main checkout (${slash(linked)})`);
  const out = [];
  const readable = readableGits(root, env);
  for (const { key, top } of [...readable.slice(1), readable[0]]) {
    try {
      const line = undoGit(key, top, env);
      if (line !== null) out.push(line);
    } catch (err) {
      say(out);
      process.stderr.write(failLine(key, err));
      return 2;
    }
  }
  say(out.length > 0 ? out : ['migrate: nothing to undo']);
  return 0;
}

/** @param {string[]} argv
 *  @returns {Promise<number>} plan: 0 a plan or nothing to move, 1 refused; apply: 0 none left, 1 manual items;
 *  undo: 0 restored or nothing to undo; 2 usage, a refused apply or an error */
export async function main(argv) {
  if (argv.length !== 1 || !MODES.includes(argv[0])) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const project = projectOf(process.cwd());
  if (argv[0] === 'apply') return applyMode(project);
  if (argv[0] === 'undo') return undoMode(project);
  const { code, lines } = planLines(planOf(project));
  say(lines);
  return code;
}
