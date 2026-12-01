// @ts-check
// trunk's paths: the compares of ../proc.mjs, the form a printed path takes, sort keys, the page's file URL, and the
// spellings a path takes across Windows and WSL. Importing it runs nothing.
import path from 'node:path';
import { canon, slash } from '../proc.mjs';

export { canon, samePath, isUnder, slash } from '../proc.mjs';

const isWin = process.platform === 'win32';

// The bytes a file URL keeps as they are; every other byte is written %XX.
const URL_SAFE = /^[A-Za-z0-9/._~-]$/;

/**
 * The form every printed path takes: on win32 the canonical path with / for \ (C:/…), which Claude's tools, every
 * shell, git and node all read; on POSIX the path as given.
 * @param {string} p
 * @returns {string}
 */
export function show(p) {
  return isWin ? slash(canon(p)) : p;
}

/**
 * p relative to root with / between its parts, for sorting and for git pathspecs.
 * @param {string} root
 * @param {string} p
 * @returns {string}
 */
export function posixKey(root, p) {
  return slash(path.relative(root, p));
}

/**
 * @param {string} s
 * @returns {string}
 */
function percentEncode(s) {
  let out = '';
  for (const byte of Buffer.from(s, 'utf8')) {
    const c = String.fromCharCode(byte);
    out += URL_SAFE.test(c) ? c : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * The file URL of p, with every UTF-8 byte outside [A-Za-z0-9/._~-] written %XX in upper-case hex: the form Weft keeps
 * for a path holding a space or a non-ASCII letter. On win32 the path is written /C:/… with the drive's colon kept.
 * @param {string} p
 * @returns {string}
 */
export function fileUrl(p) {
  if (!isWin) return `file://${percentEncode(p)}`;
  const s = `/${slash(p)}`;
  const drive = /^\/[A-Za-z]:/.test(s) ? s.slice(0, 3) : '';
  return `file://${drive}${percentEncode(s.slice(drive.length))}`;
}

/**
 * True when s is an absolute path of the other kind of system: a Windows path (C:\ or C:/) seen on POSIX, or a POSIX
 * path (one leading /, not a //server share) seen on win32. git writes such paths into a worktree's records when the
 * repo is also used from that other system.
 * @param {string} s
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isForeignAbs(s, platform = process.platform) {
  return platform === 'win32' ? /^\/(?!\/)/.test(s) : /^[A-Za-z]:[\\/]/.test(s);
}

/**
 * The Windows path of a path inside WSL: /mnt/<x>/… is the Windows drive <X>:\…; any other path is reached through
 * \\wsl.localhost\<distro>. null when that path needs a distro name and none is given.
 * @param {string} p
 * @param {string} [distro]
 * @returns {string|null}
 */
export function wslWindowsPath(p, distro) {
  const mounted = /^\/mnt\/([A-Za-z])(?=\/|$)(.*)$/.exec(p);
  if (mounted !== null) return `${mounted[1].toUpperCase()}:\\${mounted[2].slice(1).replaceAll('/', '\\')}`;
  return distro ? `\\\\wsl.localhost\\${distro}${p.replaceAll('/', '\\')}` : null;
}

/**
 * True when p is a Windows path into a WSL file system (\\wsl$\… or \\wsl.localhost\…, either slash).
 * @param {string} p
 * @returns {boolean}
 */
export function isWslUnc(p) {
  return /^[\\/]{2}wsl(\$|\.localhost)[\\/]/i.test(p);
}
