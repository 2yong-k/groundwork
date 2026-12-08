// The account CLI token read that scripts/cli.mjs and scripts/db-push.mjs share: scripts/cli.json loaded and checked,
// the token read from the OS store for one call (macOS keychain, Windows Credential Manager, Linux Secret Service),
// the command a person runs to store it, the store mode's write on macOS and Windows, and the child env. The token
// goes only into a child's env (or, when a person stores it, the stdin of the keychain tool or of Windows PowerShell):
// never into argv, a file, this process's env or any output. Node built-ins and ./proc.mjs only; importing it runs
// nothing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';
import { capture, SetupError } from './proc.mjs';

/** @typedef {{ words: string[], flags: string[] }} Entry */
/** @typedef {{ item: string | null, account: string, env: string, clear: string[], free: Entry[], refuse: Entry[],
 *    person: Entry[], bare: 'token' | 'person' | 'refuse' }} Row */
/** @typedef {{ version: 1, clis: Record<string, Row> }} Table */
/** @typedef {{ ok: true, value: string } | { ok: false, reason: 'missing' | 'unavailable', detail: string }} ReadResult
 *  The ok form is an object whose util.inspect.custom and toJSON print `[redacted]` for value. */

// The token a free run carries: a call that needs a real token fails auth with it instead of using a global login.
export const PLACEHOLDER = 'no-token-free-run';

// A store read that takes longer is waiting on a prompt nobody answers.
export const READ_TIMEOUT_MS = 30000;

// The other bin names each catalog CLI publishes.
export const ALIASES = Object.freeze({
  fly: 'flyctl', vc: 'vercel', ntl: 'netlify', wrangler2: 'wrangler', 'cf-wrangler': 'wrangler',
});

const entry = (bin, trusted, env, rivals, debug) => Object.freeze({
  bin, trusted, env, rivals: Object.freeze(rivals), debug: Object.freeze(debug),
});

// Per account CLI: the binary, whether it is found only on trusted PATH entries (never node_modules/.bin), the env var
// that carries its token, its rivals (other token vars that would beat that one, and API base-URL overrides that would
// send the token to another host) and its debug switches that may print the token or turn its redaction off.
export const CATALOG = Object.freeze({
  gh: entry('gh', true, 'GH_TOKEN', ['GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'], []),
  supabase: entry('supabase', false, 'SUPABASE_ACCESS_TOKEN', ['SUPABASE_API_URL', 'SUPABASE_PROFILE', 'SUPABASE_HOME'],
    ['SUPABASE_OTLP_ENDPOINT']),
  eas: entry('eas', false, 'EXPO_TOKEN', ['EXPO_STAGING', 'EXPO_LOCAL'], ['EXPO_DEBUG', 'DEBUG']),
  vercel: entry('vercel', false, 'VERCEL_TOKEN', [
    'VERCEL_AUTH_TOKEN', 'VERCEL_OIDC_TOKEN', 'VERCEL_OIDC_TOKEN_FILE', 'VERCEL_AI_GATEWAY_URL',
    'VERCEL_AGENT_RUNS_API_URL', 'VERCEL_BLOB_API_URL', 'NEXT_PUBLIC_VERCEL_BLOB_API_URL', 'VERCEL_LEADERBOARD_URL',
    'VERCEL_OBSERVABILITY_EVENTS_URL', 'VERCEL_SCHEDULE_BASE_URL', 'VERCEL_SECURITY_FINDINGS_API_URL',
    'VERCEL_TEMPLATES_API_URL',
  ], ['DEBUG', 'DEBUG_FETCH']),
  flyctl: entry('flyctl', true, 'FLY_API_TOKEN', ['FLY_ACCESS_TOKEN', 'FLY_API_BASE_URL', 'FLY_FLAPS_BASE_URL',
    'FLY_UIEX_BASE_URL'], []),
  wrangler: entry('wrangler', false, 'CLOUDFLARE_API_TOKEN', ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL',
    'CLOUDFLARE_API_BASE_URL', 'CF_API_TOKEN', 'CF_API_KEY', 'CF_EMAIL', 'CF_API_BASE_URL', 'WRANGLER_API_ENVIRONMENT'],
  ['WRANGLER_LOG_SANITIZE']),
  netlify: entry('netlify', false, 'NETLIFY_AUTH_TOKEN', ['NETLIFY_API_URL', 'NETLIFY_SOCKETEER_URL'], ['DEBUG']),
});

// vercel refuses a token value holding '-' on some subcommands, their --help included.
export function placeholderFor(cli) {
  return cli === 'vercel' ? PLACEHOLDER.replaceAll('-', '_') : PLACEHOLDER;
}

// A row named after one of these would make the wrapper hand a token to any program: never an account CLI.
const NOT_CLIS = Object.freeze(['node', 'env', 'printenv', 'sh', 'bash', 'zsh', 'dash', 'fish', 'pwsh', 'powershell',
  'cmd', 'python', 'python3', 'ruby', 'perl', 'deno', 'bun', 'bunx', 'npx', 'pnpm', 'pnpx', 'npm', 'yarn', 'corepack',
  'script', 'tmux', 'screen', 'xargs', 'sudo', 'doas']);

const ROW_KEYS = ['item', 'account', 'env', 'clear', 'free', 'refuse', 'person', 'bare'];
const ENTRY_KEYS = ['words', 'flags'];
const BARE = ['token', 'person', 'refuse'];
const CLI_NAME = /^[a-z][a-z0-9-]*$/;
// No leading '-': the store tools would read the item as an option.
const ITEM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9:._-]*\*?$/;
const FLAG = /^(-[A-Za-z0-9]|--[A-Za-z0-9][A-Za-z0-9-]*)$/;
const ITEM_RULE = 'must start with a letter or digit, then up to 99 of A-Z a-z 0-9 . _ -';
const ENV_RULE = 'must be an env name of A-Z 0-9 _';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (obj, key, fallback) => (Object.hasOwn(obj, key) ? obj[key] : fallback);
const resolveAlias = (name) => (Object.hasOwn(ALIASES, name) ? ALIASES[name] : name);

// A message names the key path and the rule, never a value from the file but a key name.
const problem = (keyPath, text) => new SetupError(`scripts/cli.json: ${keyPath}: ${text}`);

function noUnknownKey(obj, allowed, keyPath) {
  const key = Object.keys(obj).find((k) => !allowed.includes(k));
  if (key !== undefined) throw problem(keyPath, `unknown key ${JSON.stringify(key)}`);
}

function listOf(value, keyPath, each) {
  if (!Array.isArray(value)) throw problem(keyPath, 'must be a list');
  return Array.from(value, (v, i) => each(v, `${keyPath}[${i}]`));
}

function matching(re, text) {
  return (v, keyPath) => {
    if (typeof v !== 'string' || !re.test(v)) throw problem(keyPath, text);
    return v;
  };
}

function checkEntry(value, keyPath) {
  if (!isObject(value)) throw problem(keyPath, 'must be an object');
  noUnknownKey(value, ENTRY_KEYS, keyPath);
  const words = listOf(own(value, 'words', []), `${keyPath}.words`, matching(WORD, 'not a command word'));
  const flags = listOf(own(value, 'flags', []), `${keyPath}.flags`, matching(FLAG, 'not a flag (-x or --name)'));
  if (words.length === 0 && flags.length === 0) throw problem(keyPath, 'an entry needs words or flags');
  return { words, flags };
}

function checkEnv(cli, row, at) {
  if (!Object.hasOwn(row, 'env')) throw problem(`${at}.env`, 'missing');
  const env = matching(ENV_NAME, ENV_RULE)(row.env, `${at}.env`);
  if (Object.hasOwn(CATALOG, cli)) {
    if (env !== CATALOG[cli].env) throw problem(`${at}.env`, `must be ${CATALOG[cli].env} for ${cli}`);
    return env;
  }
  const owner = Object.keys(CATALOG).find((c) => CATALOG[c].env === env || CATALOG[c].rivals.includes(env));
  if (owner !== undefined) throw problem(`${at}.env`, `${env} belongs to ${owner}`);
  return env;
}

function checkRow(cli, row) {
  const at = `clis.${cli}`;
  if (!isObject(row)) throw problem(at, 'must be an object');
  noUnknownKey(row, ROW_KEYS, at);
  if (!Object.hasOwn(row, 'item')) throw problem(`${at}.item`, 'missing');
  const item = row.item === null ? null : matching(ITEM, `${ITEM_RULE}, or null`)(row.item, `${at}.item`);
  const account = Object.hasOwn(row, 'account') ? matching(ITEM, ITEM_RULE)(row.account, `${at}.account`) : cli;
  const env = checkEnv(cli, row, at);
  const clear = listOf(own(row, 'clear', []), `${at}.clear`, matching(ENV_NAME, ENV_RULE));
  const entries = (key) => listOf(own(row, key, []), `${at}.${key}`, checkEntry);
  const [free, refuse, person] = [entries('free'), entries('refuse'), entries('person')];
  const bare = own(row, 'bare', 'token');
  if (!BARE.includes(bare)) throw problem(`${at}.bare`, 'must be token, person or refuse');
  return { item, account, env, clear, free, refuse, person, bare };
}

/** @returns {Table} a new table with every default filled; the input is not changed */
export function validateTable(value) {
  if (!isObject(value)) throw problem('(top)', 'must be an object');
  noUnknownKey(value, ['version', 'clis'], '(top)');
  if (!Object.hasOwn(value, 'version')) throw problem('version', 'missing');
  if (value.version !== 1) throw problem('version', 'this wrapper reads version 1');
  const clis = own(value, 'clis', undefined);
  if (!isObject(clis)) throw problem('clis', 'must be an object');
  const out = {};
  for (const cli of Object.keys(clis)) {
    const quoted = JSON.stringify(cli);
    if (!CLI_NAME.test(cli)) throw problem('clis', `a CLI name is lowercase letters, digits and -, not ${quoted}`);
    const target = resolveAlias(cli);
    if (target !== cli) throw problem('clis', `${quoted} is another name of ${target}; use the ${target} row`);
    if (NOT_CLIS.includes(cli)) {
      throw problem('clis', `${quoted} is a shell, interpreter or runner, not an account CLI`);
    }
    out[cli] = checkRow(cli, clis[cli]);
  }
  return { version: 1, clis: out };
}

/** @returns {Table} <root>/scripts/cli.json, checked */
export function loadTable(root) {
  let text;
  try {
    text = readFileSync(path.join(root, 'scripts', 'cli.json'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new SetupError('scripts/cli.json: missing');
    throw new SetupError(`scripts/cli.json: cannot read (${err.code})`);
  }
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    // Not the parser's message: it quotes the file.
    throw new SetupError('scripts/cli.json: not valid JSON');
  }
  return validateTable(value);
}

/** @returns {{ cli: string, row: Row }} the row of name or of the CLI it is another name of */
export function rowFor(table, name) {
  const cli = resolveAlias(name);
  if (!Object.hasOwn(table.clis, cli)) {
    const shown = /^[A-Za-z0-9._:-]+$/.test(name) ? name : JSON.stringify(name);
    const rows = Object.keys(table.clis).join(', ') || 'none';
    throw new SetupError(`no row for ${shown} in scripts/cli.json (rows: ${rows})`);
  }
  const row = table.clis[cli];
  if (row.item === null) {
    throw new SetupError(`scripts/cli.json: clis.${cli}.item: not set; put this project's store item name there`);
  }
  return { cli, row };
}

const RUNNERS = ['npx', 'pnpm', 'pnpx', 'yarn', 'npm', 'bunx', 'bun', 'exec', 'dlx', 'x'];
// A trailing @<version>, never a leading @scope.
const unversioned = (word) => word.replace(/(?<=.)@[^/]*$/, '');

// The CLI a script spawns, past a package runner (pnpm exec supabase, npx supabase@2), and its row; null for a tool that is no account CLI.
export function tokenRow(root, argv) {
  // Loaded first: a project with this read but no table must not fall back to a global login.
  const table = loadTable(root);
  const isCli = (cli) => Object.hasOwn(CATALOG, cli) || Object.hasOwn(table.clis, cli);
  const known = (word) => typeof word === 'string' && isCli(resolveAlias(unversioned(word)));
  // A runner flag's value never hides the CLI (pnpm --filter web exec supabase); another tool is read by its name only.
  const word = RUNNERS.includes(argv[0]) ? argv.slice(1).find(known) : argv[0];
  if (typeof word !== 'string') return null;
  const name = unversioned(word);
  return isCli(resolveAlias(name)) ? rowFor(table, name) : null;
}

const WAITING = 'a store prompt may be waiting';
// Windows shows no store prompt: a read or write that times out there is PowerShell that did not finish.
const SLOW = `PowerShell did not finish in ${READ_TIMEOUT_MS / 1000} s`;
/** The detail of a read's or write's SetupError: its message, or for a timeout WAITING (SLOW on Windows). */
const failDetail = (err, platform) => (!err.message.endsWith(`timed out after ${READ_TIMEOUT_MS} ms`) ? err.message
  : platform === 'win32' ? SLOW : WAITING);
const CONSTRAINED = 'PowerShell runs in Constrained Language Mode';
const NODE_DEBUG = 'NODE_DEBUG is set';
const missing = () => ({ ok: false, reason: 'missing', detail: 'not found' });
const unavailable = (detail) => ({ ok: false, reason: 'unavailable', detail });

// util.inspect, console.log and JSON.stringify of a good read show [redacted] for the value.
function okResult(value) {
  const shown = () => ({ ok: true, value: '[redacted]' });
  return Object.freeze({ ok: true, value, toJSON: shown, [inspect.custom]: shown });
}

function firstLine(bytes) {
  return bytes.toString('utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
}

// Windows PowerShell may write a CLIXML block (progress, an error record) to stderr ahead of the message itself.
function powerShellLine(bytes) {
  return bytes.toString('utf8').split(/\r?\n/).map((l) => l.trim())
    .find((l) => l !== '' && !l.startsWith('#< CLIXML') && !l.startsWith('<')) ?? '';
}

function exited(head, stderr) {
  const line = firstLine(stderr);
  return line === '' ? head : `${head}: ${line}`;
}

// Each read returns the value as a string, or a failed ReadResult.
function readDarwin(item, spawn, keychain) {
  const args = ['find-generic-password', '-s', item, '-w', ...(keychain ? [keychain] : [])];
  const r = spawn('/usr/bin/security', args, { timeout: READ_TIMEOUT_MS });
  if (r.status === 44) return missing();
  if (r.status !== 0) return unavailable(exited(`security exited ${r.status}`, r.stderr));
  const out = r.stdout.toString('utf8');
  const value = out.endsWith('\n') ? out.slice(0, -1) : out;
  // A CLI's own global login item, as go-keyring stores it, is never a project token.
  return value.startsWith('go-keyring-') ? unavailable('go-keyring value') : value;
}

// Fed on stdin to Windows PowerShell 5.1 as one line, since -Command - runs stdin one statement at a time. It reads the
// generic credential named by CLI_TOKEN_ITEM through CredReadW and prints its blob as base64; the struct spells the
// written time as two ints, so the layout holds on x86 and x64. Exit 0: the blob printed. 3: no such credential.
// 4: this logon session has no credential set (a service, SSH or runas). 5: Constrained Language Mode, where an
// application control policy blocks Add-Type. 6: anything else, its message on stderr.
const WIN_READER = `if ($ExecutionContext.SessionState.LanguageMode -eq 'ConstrainedLanguage') { exit 5 }; try { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class GwCredRead { [StructLayout(LayoutKind.Sequential)] struct Cred { public int Flags; public int Type; public IntPtr TargetName; public IntPtr Comment; public int WrittenLow; public int WrittenHigh; public int BlobSize; public IntPtr Blob; public int Persist; public int AttributeCount; public IntPtr Attributes; public IntPtr TargetAlias; public IntPtr UserName; } [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredReadW(string target, int type, int flags, out IntPtr cred); [DllImport("advapi32.dll")] static extern void CredFree(IntPtr cred); public static int Read(string target, out byte[] blob) { blob = null; IntPtr p; if (!CredReadW(target, 1, 0, out p)) return Marshal.GetLastWin32Error(); try { Cred c = (Cred)Marshal.PtrToStructure(p, typeof(Cred)); blob = new byte[c.BlobSize]; if (c.BlobSize > 0) Marshal.Copy(c.Blob, blob, 0, c.BlobSize); return 0; } finally { CredFree(p); } } }'; $b = $null; $r = [GwCredRead]::Read($env:CLI_TOKEN_ITEM, [ref]$b); if ($r -eq 1168) { exit 3 }; if ($r -eq 1312) { exit 4 }; if ($r -ne 0) { [Console]::Error.WriteLine('CredRead error ' + $r); exit 6 }; [Console]::Out.Write([Convert]::ToBase64String($b)); [Console]::Out.Flush(); exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 6 }
`;

// cmdkey and the Credential Manager screen store UTF-16LE; the store mode's writer stores the value's bytes (UTF-8).
function decodeBlob(stdout) {
  const text = stdout.toString('latin1').trim();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return unavailable('the reader printed no base64');
  const bytes = Buffer.from(text, 'base64');
  const wide = bytes.length % 2 === 0 && bytes.every((b, i) => i % 2 === 0 || b === 0);
  const value = bytes.toString(wide ? 'utf16le' : 'utf8');
  return value.endsWith('\0') ? value.slice(0, -1) : value;
}

function readWindows(item, spawn) {
  // This process's SystemRoot, as proc.mjs takes it; a relative one counts as unset.
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.win32.isAbsolute(systemRoot)) return unavailable('SystemRoot is not set');
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'CLI_TOKEN_ITEM') delete env[key];
  env.CLI_TOKEN_ITEM = item;
  const program = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-Command', '-'];
  const r = spawn(program, args, { env, input: WIN_READER, timeout: READ_TIMEOUT_MS });
  if (r.status === 0) return decodeBlob(r.stdout);
  if (r.status === 3) return missing();
  if (r.status === 4) return unavailable('no credential set for this logon session (1312)');
  if (r.status === 5) return unavailable(CONSTRAINED);
  const line = r.status === 6 ? powerShellLine(r.stderr) : '';
  return unavailable(line === '' ? `powershell.exe exited ${r.status}` : `PowerShell: ${line}`);
}

// The most characters the Windows store mode takes: CRED_MAX_CREDENTIAL_BLOB_SIZE bytes, one byte a character.
export const WIN_BLOB_CHARS = 2560;

// Run by Windows PowerShell 5.1 from -EncodedCommand, so stdin holds the value alone and is never parsed as script:
// nothing in this text reads stdin as PowerShell input. It stops outside Full Language Mode before anything reads
// stdin. The C# pins one buffer before reading into it, reads the value's ASCII bytes from stdin, checks them against
// CLI_TOKEN_LENGTH and the value rules, and writes them as the blob of the generic credential named by
// CLI_TOKEN_ITEM, kept on this machine only; the buffer is cleared after (best effort: the value's JS string stays
// until collected). Exit 0: written. 4: this logon session has no credential set. 5: not Full Language Mode.
// 6: anything else, its message on stderr. 7: stdin held another value than was sent. The text holds no backtick,
// backslash or dollar-brace, so this template literal is the script as written.
export const WIN_WRITER = `if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { exit 5 }
$ProgressPreference = 'SilentlyContinue'
try {
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
public static class GwCredWrite {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Cred {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public int WrittenLow; public int WrittenHigh; public int BlobSize; public IntPtr Blob;
    public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWriteW(ref Cred cred, int flags);
  const int MaxChars = 2560;
  public static int Write(string target, string user, string length) {
    int want;
    if (!int.TryParse(length, out want) || want < 1 || want > MaxChars) return 7;
    byte[] raw = new byte[MaxChars + 1];
    GCHandle pin = GCHandle.Alloc(raw, GCHandleType.Pinned);
    int n = 0;
    try {
      using (Stream stdin = Console.OpenStandardInput()) {
        int got;
        while (n < raw.Length && (got = stdin.Read(raw, n, raw.Length - n)) > 0) n += got;
      }
      if (n != want) return 7;
      for (int i = 0; i < n; i++) if (raw[i] < 0x20 || raw[i] > 0x7e) return 7;
      if (raw[0] == 0x20 || raw[n - 1] == 0x20) return 7;
      Cred c = new Cred();
      c.Flags = 0; c.Type = 1; c.TargetName = target; c.UserName = user; c.Persist = 2;
      c.BlobSize = n; c.Blob = pin.AddrOfPinnedObject();
      if (CredWriteW(ref c, 0)) return 0;
      int err = Marshal.GetLastWin32Error();
      if (err == 1312) return 4;
      Console.Error.WriteLine("CredWrite error " + err);
      return 6;
    } finally {
      Array.Clear(raw, 0, raw.Length);
      pin.Free();
    }
  }
}
'@ -ErrorAction Stop
$r = [GwCredWrite]::Write($env:CLI_TOKEN_ITEM, $env:CLI_TOKEN_ACCOUNT, $env:CLI_TOKEN_LENGTH)
exit $r
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 6 }
`;

const WRITER_ARGS = Object.freeze(['-NoProfile', '-NonInteractive', '-EncodedCommand',
  Buffer.from(WIN_WRITER, 'utf16le').toString('base64')]);
const WRITER_ENV = new Set(['CLI_TOKEN_ITEM', 'CLI_TOKEN_ACCOUNT', 'CLI_TOKEN_LENGTH']);

// Writes value under the row's item; null when written, else the detail of the failure. The value goes only to the
// child's stdin, as a Buffer zeroed once the spawn returns.
function writeWindows(row, value, spawn) {
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.win32.isAbsolute(systemRoot)) return 'SystemRoot is not set';
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (WRITER_ENV.has(key.toUpperCase())) delete env[key];
  env.CLI_TOKEN_ITEM = row.item;
  env.CLI_TOKEN_ACCOUNT = row.account;
  env.CLI_TOKEN_LENGTH = String(value.length);
  const program = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const input = Buffer.from(value, 'ascii');
  let r;
  try {
    r = spawn(program, [...WRITER_ARGS], { env, input, timeout: READ_TIMEOUT_MS });
  } finally {
    input.fill(0);
  }
  if (r.status === 0) return null;
  if (r.status === 4) return 'no credential set for this logon session (1312)';
  if (r.status === 5) return CONSTRAINED;
  if (r.status === 7) return 'the writer read another value than was sent';
  const line = r.status === 6 ? powerShellLine(r.stderr).replaceAll(value, '[token]') : '';
  return line === '' ? `powershell.exe exited ${r.status}` : `PowerShell: ${line}`;
}

function readSecretService(item, spawn) {
  const r = spawn('secret-tool', ['lookup', 'service', item], { trusted: true, timeout: READ_TIMEOUT_MS });
  if (r.status === 0) return r.stdout.toString('utf8');
  // secret-tool says nothing for an item it does not find, and for a locked keyring whose unlock prompt was dismissed.
  if (r.status === 1 && firstLine(r.stderr) === '') return missing();
  return unavailable(exited(`secret-tool exited ${r.status}`, r.stderr));
}

/**
 * The row's token from this OS's store; never from the env. spawn has proc.mjs capture's signature; keychain (macOS
 * only) names a keychain file, for tests.
 * @returns {ReadResult}
 */
export function readToken(row, { platform = process.platform, spawn = capture, keychain } = {}) {
  if (typeof row?.item !== 'string') throw new TypeError('readToken: the row has no item');
  // Node's child_process debug log writes each spawn's env to stderr, and the token travels only in that env.
  if (process.env.NODE_DEBUG) return unavailable(NODE_DEBUG);
  let read;
  try {
    if (platform === 'darwin') read = readDarwin(row.item, spawn, keychain);
    else if (platform === 'win32') read = readWindows(row.item, spawn);
    else read = readSecretService(row.item, spawn);
  } catch (err) {
    if (err?.name !== 'SetupError') throw err;
    return unavailable(failDetail(err, platform));
  }
  if (typeof read !== 'string') return read;
  if (read === '' || /[\r\n\0]/.test(read)) return unavailable('bad value');
  return okResult(read);
}

// What a person runs in their own terminal to store or rotate the token; each prompts for it with no echo. macOS and
// Windows go through the wrapper's store mode: their own hidden prompts cut long tokens (the keychain tool's keeps 128
// characters, cmdkey's about 256).
export function storeCommand(cli, row, platform = process.platform) {
  if (platform === 'darwin' || platform === 'win32') return `node scripts/cli.mjs --store ${cli}`;
  return `secret-tool store --label=${row.item} service ${row.item}`;
}

// The keychain tool's interactive mode reads lines of up to 4096 bytes, the LF included; a longer one is split and its
// tail runs as another command, echoing part of the value. At exactly 4096 the LF is read as a second, empty command
// whose status 0 hides a failed write, so the line stays one byte under.
export const STORE_LINE_MAX = 4095;

const escaped = (text) => text.replace(/[\\"]/g, (ch) => `\\${ch}`);

/**
 * The interactive-mode line that stores value under the row's item, LF included; keychain (tests only) names a
 * keychain file. When it would pass STORE_LINE_MAX bytes: the most plain characters this row's line takes.
 * @returns {{ ok: true, line: string } | { ok: false, limit: number }}
 */
export function storeLine(row, value, keychain) {
  const file = keychain ? ` "${escaped(keychain)}"` : '';
  const line = (v) => `add-generic-password -U -a ${row.account} -s ${row.item} -w "${escaped(v)}"${file}\n`;
  const text = line(value);
  if (Buffer.byteLength(text) <= STORE_LINE_MAX) return { ok: true, line: text };
  return { ok: false, limit: STORE_LINE_MAX - Buffer.byteLength(line('')) };
}

/**
 * Why a typed value cannot be stored, or null. Nothing is echoed, so a stray Ctrl-D, Esc or arrow key, or a blank
 * picked up at either end, would be stored unseen; the keychain tool reads any character outside printable ASCII
 * back as hex. No real token holds one.
 * @returns {string | null}
 */
export function valueProblem(value) {
  if (value === '') return 'the value is empty';
  // A Windows console window that does not paste with Ctrl+V passes the key itself through.
  if (value.includes('\u0016')) {
    return 'the value holds Ctrl+V, which this console window does not paste with: paste with a right-click';
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) return 'the value holds a control character';
  if (/^\s|\s$/.test(value)) return 'the value starts or ends with a space';
  if (/[^ -~]/.test(value)) {
    return 'the value holds a character outside printable ASCII, '
      + 'such as a non-breaking or zero-width space from a copy';
  }
  return null;
}

const SEPARATE = "store it in a separate terminal window, not Claude's ! prompt, and never paste it into chat";
const LOCKED = 'if your keyring is locked, unlock it and retry before storing again';
const LINUX_FIX = 'install libsecret-tools and gnome-keyring and run inside a D-Bus session '
  + '(WSL: enable systemd or use dbus-run-session)';

function storeFix(detail, platform) {
  if (detail === SLOW) return 'a first-run compile or an antivirus scan can make it that slow; run it again';
  if (detail === WAITING) return "answer or close the store's prompt on your desktop, then run it again";
  if (detail === NODE_DEBUG) {
    return "unset NODE_DEBUG and run it again: Node's debug output prints a child's environment, the token with it";
  }
  if (platform === 'darwin') {
    return 'unlock your login keychain in Keychain Access, then run it again from a terminal in your desktop session';
  }
  if (platform !== 'win32') return LINUX_FIX;
  if (detail.endsWith('(1312)')) {
    return 'run it from your own Windows sign-in, not over SSH, as a service or through runas';
  }
  if (detail === CONSTRAINED) {
    return "an application control policy keeps PowerShell from reading or writing the store here; "
      + "ask the machine's administrator";
  }
  if (detail.endsWith('CredWrite error 87')) return 'delete the item in Credential Manager, then store it again';
  return 'check that Windows PowerShell runs on this machine, then run it again';
}

/** @returns {string[]} how to store the row's token on this OS, without a prefix: the command, indented, then where */
export function storeSteps(cli, row, platform = process.platform) {
  return [`  ${storeCommand(cli, row, platform)}`, SEPARATE];
}

/** @returns {string[]} the lines that explain a failed read and its fix, without a prefix */
export function storeHint(cli, row, result, platform = process.platform) {
  const command = `  ${storeCommand(cli, row, platform)}`;
  if (result.reason === 'missing') {
    return [
      `no ${cli} token stored under "${row.item}"`,
      ...storeSteps(cli, row, platform),
      ...(platform === 'darwin' || platform === 'win32' ? [] : [LOCKED]),
    ];
  }
  if (result.detail === 'bad value') {
    return [`the item "${row.item}" holds an empty value or a line break; store it again:`, command, SEPARATE];
  }
  if (result.detail === 'go-keyring value') {
    return [`the item "${row.item}" names a CLI's own global login item; set another item name in scripts/cli.json`];
  }
  return [`cannot read the token store (${result.detail})`, storeFix(result.detail, platform)];
}

/** @typedef {{ ok: true, lines: string[] } | { ok: false, reason: 'setup' | 'missing' | 'unavailable', lines: string[] }}
 *  StoreResult  lines are without a prefix and never hold the value. */

// macOS: through the keychain tool's interactive mode, the line on its stdin; null when written, else the detail.
function writeDarwin(value, line, spawn) {
  const r = spawn('/usr/bin/security', ['-i'], { input: line, timeout: READ_TIMEOUT_MS });
  if (r.status === 0) return null;
  // stdout is never shown; stderr's first line may quote the line, so the value and its escaped form are hidden.
  const shown = exited(`security exited ${r.status}`, r.stderr);
  return shown.replaceAll(escaped(value), '[token]').replaceAll(value, '[token]');
}

// Why a read back that differs: macOS reads by service, so an item of that name under another account may come
// first; Windows has one item per name, so the write itself went wrong.
const DIFFERS = {
  darwin: 'another item with that name under another account may come first: '
    + 'delete it in Keychain Access and store again',
  win32: 'run the same command again; if it repeats, delete the item in Credential Manager and store it again',
};

/**
 * macOS and Windows: stores value under the row's item, the value on a child's stdin only (never argv, env, a file or
 * output), then reads it back. spawn has proc.mjs capture's signature; keychain (macOS) names a keychain file, for
 * tests. Another platform has no store mode and throws a TypeError.
 * @returns {StoreResult}
 */
export function storeToken(cli, row, value, { platform = process.platform, spawn = capture, keychain } = {}) {
  if (platform !== 'darwin' && platform !== 'win32') throw new TypeError(`storeToken: no store mode on ${platform}`);
  const bad = valueProblem(value);
  if (bad !== null) return { ok: false, reason: 'setup', lines: [bad] };
  const built = platform === 'darwin' ? storeLine(row, value, keychain)
    : { ok: value.length <= WIN_BLOB_CHARS, limit: WIN_BLOB_CHARS };
  if (!built.ok) {
    const over = `the value is ${value.length} characters; the store takes at most ${built.limit} for "${row.item}"`;
    return { ok: false, reason: 'setup', lines: [over] };
  }
  const cannot = (detail) => {
    const fix = platform === 'win32' || detail === WAITING || detail === NODE_DEBUG ? [storeFix(detail, platform)] : [];
    return { ok: false, reason: 'unavailable', lines: [`cannot write the token store (${detail})`, ...fix] };
  };
  // Node's child_process debug log writes each spawn's options, the value on stdin with them.
  if (process.env.NODE_DEBUG) return cannot(NODE_DEBUG);
  let failed;
  try {
    failed = platform === 'darwin' ? writeDarwin(value, built.line, spawn) : writeWindows(row, value, spawn);
  } catch (err) {
    if (err?.name !== 'SetupError') throw err;
    return cannot(failDetail(err, platform));
  }
  if (failed !== null) return cannot(failed);
  const back = readToken(row, { platform, spawn, keychain });
  if (!back.ok) return { ok: false, reason: back.reason, lines: storeHint(cli, row, back, platform) };
  if (back.value !== value) {
    return { ok: false, reason: 'unavailable', lines: [
      `the store returned another value (${back.value.length} characters) for "${row.item}"`, DIFFERS[platform],
    ] };
  }
  return { ok: true, lines: [`stored ${value.length} characters under "${row.item}" and read them back`] };
}

/**
 * A copy of base for the child: the row's env set to value; the row's own env var, its clear list, the CLI's rivals
 * and every catalog debug switch removed (case-blind on win32); target selectors such as GH_REPO kept.
 * @returns {Record<string, string>}
 */
export function childEnv(cli, row, base, value, { platform = process.platform } = {}) {
  const fold = platform === 'win32' ? (key) => key.toUpperCase() : (key) => key;
  const rivals = Object.hasOwn(CATALOG, cli) ? CATALOG[cli].rivals : [];
  const debug = Object.values(CATALOG).flatMap((c) => c.debug);
  const drop = new Set([row.env, ...row.clear, ...rivals, ...debug].map(fold));
  const out = { ...base };
  for (const key of Object.keys(out)) if (out[key] === undefined || drop.has(fold(key))) delete out[key];
  out[row.env] = value;
  // gh reads GH_ENTERPRISE_TOKEN for any host but github.com: the placeholder keeps a global login out there too.
  if (cli === 'gh') out.GH_ENTERPRISE_TOKEN = PLACEHOLDER;
  return out;
}
