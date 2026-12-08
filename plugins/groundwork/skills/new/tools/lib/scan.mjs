// The read-only judgements state.mjs makes about the folder it reads. The guard
// comes before any scan, so stage 0 never walks a home folder or a drive root. Node stdlib and the gates' modules
// only; importing it runs nothing and prints nothing.
import { closeSync, lstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { BOX, outsideFences } from '../../templates/gates/check-docs.mjs';
import { decoded, git, insideGit } from '../../templates/gates/hooks.mjs';
import { samePath } from '../../templates/gates/lib/proc.mjs';
import { byteCompare, lines, listNames, SPACE } from '../../templates/gates/lib/text.mjs';
import { readText } from './files.mjs';

// WSL's view of Windows: a drive, a profile folder on it, anything else on it. The profile folder's
// parent name is built so no file in the repo spells the macOS home prefix. drvfs is case-blind and realpath
// keeps the typed case, so the tests are too.
const WSL_DRIVE = /^\/mnt\/[a-z]$/i;
const WSL_PROFILE = new RegExp('^/mnt/[a-z]/' + 'Users' + '/[^/]+$', 'i');
const WSL_ON_DRIVE = /^\/mnt\/[a-z]\//i;

/** The guard line's value for cwd, a canon path: 'stop home' (the home folder, or on WSL a Windows profile folder),
 *  'stop drive-root' (a filesystem root, or on WSL a Windows drive), 'warn wsl-windows-drive' (on WSL, anywhere else
 *  on a Windows drive: slow, no exec bits) or 'ok'.
 *  @param {string} cwd  @param {{host: {wsl: boolean}, home: string}} o
 *  @returns {'ok' | 'stop home' | 'stop drive-root' | 'warn wsl-windows-drive'} */
export function guardOf(cwd, { host, home }) {
  if (host.wsl) {
    if (WSL_DRIVE.test(cwd)) return 'stop drive-root';
    if (WSL_PROFILE.test(cwd)) return 'stop home';
    if (WSL_ON_DRIVE.test(cwd)) return 'warn wsl-windows-drive';
  }
  if (samePath(cwd, home)) return 'stop home';
  if (path.parse(cwd).root === cwd) return 'stop drive-root';
  return 'ok';
}

// The lines of a document a stage-0 fact reads: the status and resume markers, source files, profile rows.
export const HEAD_RE = /^>? ?(Status|Resume at):/;
export const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|py|go|rs|sol|java|kt|swift|rb)$/;
export const PROFILE_ROW = /^\| P((10|[1-9])[^|]*\| yes |9 )/;

const SKIPPED_DIRS = new Set(['node_modules', '.venv', '.git', '.worktrees', '.superpowers', '.claude']);
const UNTRACKED_SKIPPED = new Set(['node_modules', '.venv', '.worktrees', '.superpowers', '.claude']);
// The names the Empty judgement passes over beside README and LICENSE: .git, the OS junk files, and what a
// fresh folder holds before stage 1: Claude Code's own .claude (its "don't ask again" on stage 0's
// first call writes .claude/settings.local.json), .superpowers (the scratch folder superpowers and Claude sessions
// write to before stage 1), a GitHub clone's .gitignore and .gitattributes, an editor's .idea or .vscode. Scripts
// under .superpowers/ and .claude/ are never source.
const EMPTY_NAMES = new Set([
  '.git', '.DS_Store', 'Thumbs.db', 'desktop.ini', '.claude', '.superpowers', '.gitignore', '.gitattributes', '.idea',
  '.vscode',
]);
const README_OR_LICENSE = /^(README|LICENSE)(\.[^.]+)?$/i;
const DIR_LINES = ['docs/specs', 'docs/plans', 'docs/design', 'design', 'scripts', '.github/workflows', 'docs/adr'];
const HANDOFF = 'docs/plans/handoff.md';
const MANIFESTS = ['package.json', 'pyproject.toml', 'Makefile'];
const OVERLAY_PLAN = /^\d{4}-\d{2}-\d{2}-overlay\.md$/;
const OPEN_BOX = new RegExp(`^${BOX} \\]`);
const DONE_BOX = new RegExp(`^${BOX}[xX]\\]`);

// Absent means ENOENT or ENOTDIR; any other error (no access, a loop) propagates and ends in exit 2.
const ABSENT = new Set(['ENOENT', 'ENOTDIR']);
function orAbsent(read, absent = ABSENT) {
  try {
    return read();
  } catch (err) {
    if (absent.has(err?.code)) return null;
    throw err;
  }
}

// A presence probe into a top-level folder groundwork does not own (its .git, manifest, CLAUDE.md, .baseline): no
// access reads as absent too, so a gitignored docker data folder at mode 700 hides nothing stage 0 needs. The doc walks
// still treat it as an error.
const CHILD_ABSENT = new Set([...ABSENT, 'EACCES', 'EPERM']);
const inChild = (read) => orAbsent(read, CHILD_ABSENT);
const childHas = (file) => inChild(() => statSync(file)) !== null;
const childFile = (file) => inChild(() => statSync(file).isFile()) === true;

const inCwd = (cwd, rel) => path.join(cwd, rel);
const isDir = (file) => orAbsent(() => lstatSync(file).isDirectory()) === true;
const isFile = (file) => orAbsent(() => statSync(file).isFile()) === true;

// The lines of a text document (BOM dropped, CRLF folded), or null when it is absent.
function docLines(cwd, rel) {
  const read = orAbsent(() => readText(inCwd(cwd, rel)));
  return read === null ? null : lines(read.text);
}

// Whether file holds a NUL byte in its first 8000 bytes, the test crlfSkillCopy uses for binary (an image, a PDF);
// only those bytes are read. Any read error propagates.
const BINARY_PROBE = 8000;
function isBinary(file) {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(BINARY_PROBE);
    return head.subarray(0, readSync(fd, head, 0, BINARY_PROBE, 0)).includes(0);
  } finally {
    closeSync(fd);
  }
}

// docLines for a file a scan reads whatever it holds (head, leftovers): null when it is absent or binary.
function textLines(cwd, rel) {
  return orAbsent(() => isBinary(inCwd(cwd, rel))) === false ? docLines(cwd, rel) : null;
}

// Every file under rel (no link followed, not even rel itself), cwd-relative with '/', in byte order of the whole
// path; [] when absent or not a folder.
function filesUnder(cwd, rel) {
  if (!isDir(inCwd(cwd, rel))) return [];
  const found = [];
  const walk = (at) => {
    const entries = orAbsent(() => readdirSync(inCwd(cwd, at), { withFileTypes: true }));
    if (entries === null) return;
    for (const entry of entries) {
      const child = `${at}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) found.push(child);
    }
  };
  walk(rel);
  return found.sort(byteCompare);
}

/** Source files under root, links not followed, the directories node_modules, .venv, .git, .worktrees, .superpowers
 *  and .claude skipped, the walk stopping once cap entries were visited (a download of a whole monorepo must not
 *  hang stage 0).
 *  A directory that cannot be read (gone, not a directory, no access) counts as empty: this is a size estimate.
 *  @param {string} root  @param {{cap?: number}} [o]  @returns {{count: number, capped: boolean}} */
export function walkSource(root, { cap = 5000 } = {}) {
  let count = 0;
  let visited = 0;
  const pending = [root];
  while (pending.length > 0) {
    const at = pending.pop();
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch (err) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(err?.code)) continue;
      throw err;
    }
    for (const entry of entries) {
      if (visited >= cap) return { count, capped: true };
      visited += 1;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) pending.push(path.join(at, entry.name));
      } else if (entry.isFile() && SOURCE_EXT.test(entry.name)) {
        count += 1;
      }
    }
  }
  return { count, capped: false };
}

function sourceCounts(cwd, { worktree, envOf }) {
  if (worktree === 'none') return { tracked: 0, untracked: walkSource(cwd).count };
  const listed = (args) => git(cwd, envOf(), ['ls-files', '-z', ...args]).stdout.toString('utf8').split('\0').filter((p) => p !== '');
  const tracked = listed([]).filter((p) => SOURCE_EXT.test(p)).length;
  const untracked = listed(['--others', '--exclude-standard'])
    .filter((p) => SOURCE_EXT.test(p) && !p.split('/').some((segment) => UNTRACKED_SKIPPED.has(segment))).length;
  return { tracked, untracked };
}

/** The records of `git status --porcelain=v1 -z` of dir, plus extra arguments: the two-letter state and the path
 *  (UTF-8, never quoted under -z). A rename or copy record names two paths, so it consumes the next NUL field. []
 *  with no git, and null when git exits with a non-zero status the caller allows. Any other exit (a git that refuses
 *  the repository) throws SetupError.
 *  @param {string} dir  @param {() => NodeJS.ProcessEnv | null} envOf  gitEnv, null when git is not found; called
 *  only for a repository found  @param {string[]} [extra]  @param {number[]} [allowed]
 *  @returns {{xy: string, path: string}[]} */
function statusRecords(dir, envOf, extra = [], allowed = [0]) {
  const env = envOf();
  if (env === null) return [];
  const r = git(dir, env, ['status', '--porcelain=v1', '-z', ...extra], allowed);
  if (r.status !== 0) return null;
  const fields = r.stdout.toString('utf8').split('\0');
  const records = [];
  for (let i = 0; i < fields.length; i += 1) {
    if (fields[i] === '') continue;
    records.push({ xy: fields[i].slice(0, 2), path: fields[i].slice(3) });
    if (/^[RC]|^.[RC]/.test(fields[i])) i += 1;
  }
  return records;
}

/** The number of records in `git status --porcelain=v1 -z` under dir (the . pathspec keeps a git top above dir
 *  out): 0 with no work tree or no git. A git that refuses the repository throws SetupError. Untracked files are
 *  counted one by one and a nested repo stays one record; installed node_modules and .venv folders are left out,
 *  because stage 4 installs them before its .gitignore exists. GIT_LITERAL_PATHSPECS is dropped (in any case of
 *  the name, as win32 reads it): it would read the exclude pathspecs as file names.
 *  @param {string} dir  @param {() => NodeJS.ProcessEnv | null} envOf  gitEnv, null when git is not found
 *  @returns {number} */
export function countChanges(dir, envOf) {
  const globEnv = () => {
    const env = envOf();
    return env === null ? null : Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== 'GIT_LITERAL_PATHSPECS'));
  };
  return statusRecords(dir, globEnv, ['--untracked-files=all', '--', '.', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/.venv/**']).length;
}

function kindOf({ cwd, topNames, claude, profile, src }) {
  if (claude !== null && claude.some((l) => l.startsWith('## Repo map'))) return 'umbrella';
  if (topNames.every((n) => EMPTY_NAMES.has(n) || README_OR_LICENSE.test(n))) return 'empty';
  const nestedGit = topNames.some((n) => !n.startsWith('.') && isDir(inCwd(cwd, n)) && childHas(inCwd(cwd, `${n}/.git`)));
  return !profile && (src.tracked + src.untracked >= 3 || nestedGit) ? 'overlay-candidate' : 'single';
}

function overlayPlanLines(cwd) {
  const names = orAbsent(() => listNames(inCwd(cwd, 'docs/plans'), OVERLAY_PLAN)) ?? [];
  return names.map((name) => {
    const doc = docLines(cwd, `docs/plans/${name}`);
    const state = doc.find((l) => /^>? ?Status:/.test(l));
    const word = state === undefined ? null : /^>? ?Status: *(\S+)/.exec(state);
    const h1 = doc.find((l) => l.startsWith('# '));
    return `overlay-plan: docs/plans/${name} status=${word === null ? 'none' : word[1]} h1=${h1 !== undefined && /overlay plan/i.test(h1) ? 'overlay' : 'other'}`;
  });
}

// The handoff-1-3: block shows the handoff; listing it among the plans made stage 0 read it as one.
function dirLines(cwd) {
  return DIR_LINES.flatMap((d) => {
    const names = (orAbsent(() => listNames(inCwd(cwd, d))) ?? []).filter((n) => `${d}/${n}` !== HANDOFF);
    if (names.length === 0) return [`dir ${d}: (none)`];
    return names.map((n) => `dir ${d}: ${n}${isDir(inCwd(cwd, `${d}/${n}`)) ? '/' : ''}`);
  });
}

function planBoxLines(cwd) {
  return filesUnder(cwd, 'docs/plans').filter((file) => file !== HANDOFF).map((file) => {
    const fences = outsideFences(docLines(cwd, file));
    const open = fences.kept.filter((l) => OPEN_BOX.test(l.text)).length + (fences.unclosed === null ? 0 : 1);
    const done = fences.kept.filter((l) => DONE_BOX.test(l.text)).length;
    return `plan-boxes ${file}: open=${open} done=${done}`;
  });
}

function headLines(cwd, roots) {
  return roots.flatMap((root) => filesUnder(cwd, root)).sort(byteCompare).flatMap((file) => {
    const heads = (textLines(cwd, file) ?? []).filter((l) => HEAD_RE.test(l)).slice(0, 2);
    return heads.length === 0 ? [] : [`head ${file}: ${heads.join(' | ')}`];
  });
}

// Sections 1 to 3 of the handoff, as awk '/^## /{on=/^## [123]\./} on' printed them.
function handoffLines(cwd) {
  const doc = docLines(cwd, HANDOFF);
  if (doc === null) return [];
  let on = false;
  const kept = doc.filter((l) => {
    if (l.startsWith('## ')) on = /^## [123]\./.test(l);
    return on;
  });
  return ['handoff-1-3: begin', ...kept, 'handoff-1-3: end'];
}

// Whether dir's .superpowers is a real folder holding a .gitignore file with nothing (lstat) at .ignore.
function ignoreMissing(dir) {
  const scratchDir = path.join(dir, '.superpowers');
  if (!isDir(scratchDir) || !childFile(path.join(scratchDir, '.gitignore'))) return false;
  return inChild(() => lstatSync(path.join(scratchDir, '.ignore'))) === null;
}

// A .superpowers/.gitignore with no .ignore beside it (a project made before groundwork placed both) hides the notes
// from a search inside the folder; place.mjs scratch-ignore adds the .ignore. Only where place does not refuse: at the
// top of a git (rg reads no .gitignore outside one) and in a real folder (a link may leave the top). Not before an
// overlay: its analysis is read-only, and its plan commit places it. A link or folder at .ignore is kept by place, so
// it counts as there. In an umbrella, each repo folder (a real folder, not a dot folder, holding its own .git) gets a
// `missing in <repo>` line after the cwd's, in byte order: place --to <repo> from the umbrella's top writes there.
function scratchIgnoreLines(cwd, { kind, worktree }) {
  if (kind === 'overlay-candidate' || worktree === 'none' || !childHas(inCwd(cwd, '.git'))) return [];
  const repos = kind !== 'umbrella' ? [] : readdirSync(cwd).sort(byteCompare)
    .filter((n) => !n.startsWith('.') && isDir(inCwd(cwd, n)) && childHas(inCwd(cwd, `${n}/.git`)) && ignoreMissing(inCwd(cwd, n)));
  return [...(ignoreMissing(cwd) ? ['scratch-ignore: missing'] : []), ...repos.map((n) => `scratch-ignore: missing in ${n}`)];
}

function repoLines(cwd, envOf) {
  const names = readdirSync(cwd).filter((n) => !n.startsWith('.') && orAbsent(() => statSync(inCwd(cwd, n)).isDirectory()) === true).sort(byteCompare);
  return names.map((name) => {
    const sub = inCwd(cwd, name);
    const hasGit = childHas(path.join(sub, '.git'));
    const manifest = MANIFESTS.find((m) => childFile(path.join(sub, m))) ?? 'none';
    const claude = childFile(path.join(sub, 'CLAUDE.md'));
    // A .git that git cannot use (a dangling worktree or submodule pointer, a moved clone) makes git die with 128: no
    // work tree there, so 0. A refused repository is still exit 2 for the cwd's changes:.
    const dirty = hasGit ? statusRecords(sub, envOf, [], [0, 128])?.length ?? 0 : 0;
    return `repo ${name}: git=${hasGit ? 'yes' : 'no'} manifest=${manifest} claude=${claude ? 'yes' : 'no'} dirty=${dirty}`;
  });
}

// One line: <gate>=<n> from ./.baseline/*.txt and <child>/<gate>=<n> from each child's, line counts, in byte order.
function baselineLines(cwd) {
  const counts = [];
  const readList = (dir, prefix, probe) => {
    for (const name of probe(() => listNames(inCwd(cwd, dir), /\.txt$/)) ?? []) {
      // A folder (or anything else that is not a file) named x.txt is not a list.
      const doc = isFile(inCwd(cwd, `${dir}/${name}`)) ? docLines(cwd, `${dir}/${name}`) : null;
      if (doc !== null) counts.push([`${prefix}${name.slice(0, -4)}`, doc.length]);
    }
  };
  readList('.baseline', '', orAbsent);
  for (const child of readdirSync(cwd)) {
    if (!child.startsWith('.') && isDir(inCwd(cwd, child))) readList(`${child}/.baseline`, `${child}/`, inChild);
  }
  counts.sort((a, b) => byteCompare(a[0], b[0]));
  return counts.length === 0 ? [] : [`baseline: ${counts.map(([key, n]) => `${key}=${n}`).join(' ')}`];
}

/** The default mode's facts from `kind:` through `baseline:`, in E.3's order.
 *  @param {string} cwd  @param {{worktree: string, envOf: () => NodeJS.ProcessEnv | null}} git  worktree is the
 *  worktree: fact's value, envOf gives the git environment (null when git is not found) and is called only for a
 *  repository found
 *  @returns {string[]} */
export function defaultLines(cwd, { worktree, envOf }) {
  const topNames = readdirSync(cwd).sort(byteCompare);
  const claude = docLines(cwd, 'CLAUDE.md');
  const context = docLines(cwd, 'CONTEXT.md') ?? [];
  const profile = context.some((l) => l.startsWith('## Project profile'));
  const src = sourceCounts(cwd, { worktree, envOf });
  const kind = kindOf({ cwd, topNames, claude, profile, src });
  const changes = worktree === 'none' ? 0 : countChanges(cwd, envOf);
  // grep -m1 prints nothing for an empty file; a binary file (a diagram) has no first line either.
  const specs = filesUnder(cwd, 'docs/specs').map((file) => [file, textLines(cwd, file)])
    .filter(([, doc]) => doc !== null && doc.length > 0);
  return [
    `kind: ${kind}`,
    ...overlayPlanLines(cwd),
    `src: tracked=${src.tracked} untracked=${src.untracked}`,
    `profile: ${profile ? 'yes' : 'no'}`,
    ...context.filter((l) => PROFILE_ROW.test(l)).map((l) => `profile-on: ${l}`),
    ...topNames.map((n) => `top: ${n}${isDir(inCwd(cwd, n)) ? '/' : ''}`),
    ...scratchIgnoreLines(cwd, { kind, worktree }),
    ...dirLines(cwd),
    ...specs.map(([file, doc]) => `spec-first-line ${file}: ${doc[0]}`),
    ...planBoxLines(cwd),
    ...headLines(cwd, ['docs/plans', 'docs/specs']).filter((l) => !l.startsWith(`head ${HANDOFF}: `)),
    ...handoffLines(cwd),
    `changes: ${changes}`,
    ...(kind === 'umbrella' ? [...repoLines(cwd, envOf), `umbrella-dirty: ${changes}`] : []),
    ...baselineLines(cwd),
  ];
}

// ---- overlay mode (reference/overlay.md section B.1): one block per repo, then the docs facts

// The root entries the shell's `ls -A | grep -E` kept, verbatim.
const CONFIG_NAMES = /^(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|pyproject\.toml|uv\.lock|requirements.*\.txt|go\.mod|Cargo\.toml|foundry\.toml|Makefile|\.eslintrc.*|eslint\.config\..*|\.prettierrc.*|prettier\.config\..*|biome\.jsonc?|\.flake8|setup\.cfg|tox\.ini|\.husky|lefthook\.ya?ml|\.pre-commit-config\.yaml|\.githooks|\.gitleaks\.toml|\.claude|\.env\.example|CLAUDE\.md|CONTEXT\.md|DESIGN\.md)$/;
const PYPROJECT_TOOL = /^\[tool\.(black|ruff|isort)/;
const WORKFLOW_FILE = /\.ya?ml$/;
const JOB_NAME = /^ {2}([A-Za-z0-9_-]+):/;
const CLAUDE_HEADING = /^#{1,3} /;
const DOC_LIST_CAP = 100;

// The lines of a text file under cwd, CRLF folded; [] when it is absent.
const fileLines = (cwd, rel) => docLines(cwd, rel) ?? [];

// The repos of the overlay: '.', then every immediate child folder (links not followed) holding a .git, file or
// folder, in byte order.
function overlayRepos(cwd) {
  const children = readdirSync(cwd)
    .filter((name) => isDir(inCwd(cwd, name)) && childHas(inCwd(cwd, `${name}/.git`)))
    .sort(byteCompare);
  return ['.', ...children];
}

const underRepo = (repo, rel) => (repo === '.' ? rel : `${repo}/${rel}`);

// The git facts of one repo, run in its folder (for '.' the cwd); the empty values with no
// repository there or no git. A child's .git that git cannot use (a dangling worktree or submodule pointer, a moved
// clone) makes git die with 128: no work tree there, so the empty values too, as a repo line's dirty=0; any other
// exit throws, and so does any failure for '.', whose repository the worktree: fact accepted.
function repoFacts(dir, repo, hasGit, envOf) {
  const none = { changed: 0, untracked: 0, src: 0, commits: '', authors: 0, first: '', hooksPath: '' };
  const env = hasGit ? envOf() : null;
  if (env === null) return none;
  const tracked = statusRecords(dir, envOf, ['--untracked-files=no'], repo === '.' ? [0] : [0, 128]);
  if (tracked === null) return none;
  const out = (args, allowed) => git(dir, env, args, allowed).stdout.toString('utf8');
  const changed = tracked.length;
  // A nested repo (a folder with its own .git) is not an untracked file of this one. Porcelain paths are relative to
  // the top, which for '.' can be above the cwd.
  const top = repo === '.' ? path.resolve(dir, decoded(git(dir, env, ['rev-parse', '--show-cdup']).stdout)) : dir;
  const untracked = statusRecords(dir, envOf)
    .filter((r) => r.xy === '??' && orAbsent(() => statSync(inCwd(top, `${r.path}.git`))) === null).length;
  const src = out(['ls-files', '-z']).split('\0').filter((p) => SOURCE_EXT.test(p)).length;
  // A repo with no commits fails these two with 128: empty values.
  const commits = out(['rev-list', '--count', 'HEAD'], [0, 128]).trim();
  const authors = new Set(lines(out(['log', '--format=%ae'], [0, 128]))).size;
  const [oldest] = lines(out(['log', '--reverse', '--format=%ct'], [0, 128]));
  const first = oldest === undefined ? '' : new Date(Number(oldest) * 1000).toISOString().slice(0, 10);
  const hooksPath = lines(out(['config', 'core.hooksPath'], [0, 1]))[0] ?? '';
  return { changed, untracked, src, commits, authors, first, hooksPath };
}

// `job <repo>: <file> <job>` for each job of each workflow file, <file> relative to cwd; the job names are the
// two-space keys under `jobs:`, as the shell's awk read them (here with CRLF folded).
function jobLines(cwd, repo) {
  return filesUnder(cwd, underRepo(repo, '.github/workflows')).filter((file) => WORKFLOW_FILE.test(file)).flatMap((file) => {
    let inJobs = false;
    const found = [];
    for (const line of docLines(cwd, file)) {
      if (line.startsWith('jobs:')) inJobs = true;
      else if (/^[^ #]/.test(line)) inJobs = false;
      else if (inJobs && JOB_NAME.test(line)) found.push(`job ${repo}: ${file} ${JOB_NAME.exec(line)[1]}`);
    }
    return found;
  });
}

// '.' is a repository when the worktree: fact found a top at or above the cwd (gitTopOf), so a cwd below its top
// reads that repository, or, with no git to ask (not found, or a Windows git seen from WSL), when the .git walk finds
// one, as a child is judged; a child is one when it holds its own .git, file or folder.
function repoBlock(cwd, repo, { worktree, envOf }) {
  const dir = inCwd(cwd, repo);
  const hasGit = repo === '.'
    ? worktree !== 'none' || (insideGit(cwd) && envOf() === null)
    : childHas(inCwd(dir, '.git'));
  const f = repoFacts(dir, repo, hasGit, envOf);
  const names = readdirSync(dir).filter((n) => CONFIG_NAMES.test(n)).sort(byteCompare);
  const claudeFile = inCwd(dir, 'CLAUDE.md');
  return [
    `== ${repo} git=${hasGit ? 'yes' : 'no'} changed=${f.changed} untracked=${f.untracked} src=${f.src} commits=${f.commits} authors=${f.authors} first=${f.first} hooksPath=${f.hooksPath}`,
    `config ${repo}: ${names.length === 0 ? '(none)' : names.join(' ')}`,
    ...fileLines(cwd, underRepo(repo, 'pyproject.toml')).filter((l) => PYPROJECT_TOOL.test(l)).map((l) => `pyproject ${repo}: ${l}`),
    ...jobLines(cwd, repo),
    ...(isFile(claudeFile)
      ? [`claude-md ${repo}: ${statSync(claudeFile).size} bytes`,
        ...fileLines(cwd, underRepo(repo, 'CLAUDE.md')).filter((l) => CLAUDE_HEADING.test(l)).map((l) => `heading ${repo}: ${l}`)]
      : []),
  ];
}

/** The overlay mode's facts after the first block and before `python:`: a block per repo, the docs list (the first
 *  100 files of docs/ in byte order, then the total), the docs' status heads and the Repo map lines of CLAUDE.md.
 *  @param {string} cwd  @param {{worktree: string, envOf: () => NodeJS.ProcessEnv | null}} git  worktree is the
 *  worktree: fact's value, envOf gives the git environment (null when git is not found) and is called only for a
 *  repository found
 *  @returns {string[]} */
export function overlayLines(cwd, { worktree, envOf }) {
  const docs = filesUnder(cwd, 'docs');
  const maps = fileLines(cwd, 'CLAUDE.md').flatMap((l, i) => (l.startsWith('## Repo map') ? [`repo-map: line ${i + 1}`] : []));
  return [
    ...overlayRepos(cwd).flatMap((repo) => repoBlock(cwd, repo, { worktree, envOf })),
    ...docs.slice(0, DOC_LIST_CAP).map((file) => `doc: ${file}`),
    ...(isDir(inCwd(cwd, 'docs')) ? [`docs: ${docs.length} files`] : []),
    ...headLines(cwd, ['docs']),
    ...(maps.length === 0 ? ['repo-map: none'] : maps),
  ];
}

// ---- leftovers mode: the template slots stage 4 left unfilled

const LEFTOVER_HEAD = ['CLAUDE.md', 'DESIGN.md'];
const LEFTOVER_TAIL = ['.github/workflows/security-watch.yml', '.claude/settings.json', 'scripts/db-push.mjs'];
// A {{ that does not open one of GitHub's ${{ expressions.
const SLOT = /(^|[^$])\{\{/;
const EDGE_SPACE = new RegExp(`^${SPACE}+|${SPACE}+$`, 'g');

/** One `leftover <file>:<line>: <text>` line (the line trimmed) per line holding a template slot, over CLAUDE.md,
 *  DESIGN.md, every file under docs/ (no link followed, byte order), .github/workflows/security-watch.yml,
 *  .claude/settings.json and scripts/db-push.mjs, those that exist and are not binary (an image under docs/). Files
 *  are read BOM- and CRLF-tolerant; <file> is relative to base. The caller guards base first: this walks docs/.
 *  @param {string} base  @returns {string[]} */
export function leftoverLines(base) {
  const docs = filesUnder(base, 'docs');
  return [...LEFTOVER_HEAD, ...docs, ...LEFTOVER_TAIL].flatMap((file) => (textLines(base, file) ?? [])
    .flatMap((line, i) => (SLOT.test(line) ? [`leftover ${file}:${i + 1}: ${line.replace(EDGE_SPACE, '')}`] : [])));
}
