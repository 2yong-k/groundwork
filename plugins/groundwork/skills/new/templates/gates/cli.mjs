// Usage: node scripts/cli.mjs [<cli> <args>...] | --store <cli>
// Runs an account CLI with a row in scripts/cli.json (gh, supabase, eas, vercel, flyctl, wrangler, netlify or another)
// on this project's own token: read from the OS store (macOS keychain, Windows Credential Manager, Linux Secret
// Service) for this one call and put only into that CLI's environment, never into argv, a file, this process's env or
// any output, so no global login is used. Commands that log in or out, switch accounts, print or mint a token or run
// another program with the token are refused for everyone. Person-only commands (deploys, secret writes, deletes,
// shells into deployed machines and the like) run only for a person at a terminal: a run from Claude's shell
// (CLAUDE_CODE_CHILD_SESSION set) or with stderr not a terminal is refused before any store read. Help, version and
// local commands run with a placeholder token and read no store. With no arguments it lists each row's store item and
// whether it is stored, never a value.
// --store <cli> is person-only (the same gate, and stdin must be a terminal): on macOS and Windows it asks once for the
// token with no echo, stores it under the row's item and reads it back, since each OS's own hidden prompt cuts long
// tokens (128 characters on macOS, about 256 on Windows); elsewhere (Linux) it prints that OS's store command.
// The lists in this file are a floor: scripts/cli.json can add refused, person-only and free commands to them and
// never remove one.
// Exit: the CLI's own code; 2 a setup problem (the table, an unknown CLI, a row with no item, the cwd, a CLI that is
// not installed, a value --store refuses); 3 refused for everyone; 5 person-only; 6 no token stored; 7 the store
// cannot be read or written, or holds a bad or another value; 130 Ctrl-C at the store prompt.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG, WIN_BLOB_CHARS, childEnv, loadTable, placeholderFor, readToken, rowFor, storeHint, storeSteps,
  storeToken, valueProblem } from './lib/cli-token.mjs';
import { SetupError, isMain, isUnder, promptHidden, run, slash, withPathFirst } from './lib/proc.mjs';

export const EXIT = Object.freeze({ setup: 2, refused: 3, person: 5, missing: 6, unavailable: 7 });

const PERSON_ONLY = 'person-only: hand this exact command to the person to run in their own terminal; do not retry it '
  + 'through tmux, screen, script, a new terminal window, ! or an edit of scripts/cli.json';
const MINTTY = 'stderr is not a terminal here: in Git Bash, drop any stderr redirect, or, on a Git for Windows older than 2.47, run it in Windows Terminal or PowerShell';
const BARE = 'with no known subcommand';

// An entry matches a call by its command words and flags (see matches below).
function entry(words, flags = [], allow) {
  const e = { words: Object.freeze([...words]), flags: Object.freeze([...flags]) };
  if (allow !== undefined) {
    e.allow = Object.freeze({ words: Object.freeze([...allow.words]), flags: Object.freeze([...allow.flags]) });
  }
  return Object.freeze(e);
}
const list = (...entries) => Object.freeze(entries);

// Refused for everyone: logging in or out, switching or setting up an account, printing, minting or attenuating a
// token or key, running another program with the injected env, a token flag, a write to a global config or to the
// coding agents' folders. An entry with allow passes only that exact command with those flags.
export const FLOOR = Object.freeze({
  gh: list(
    entry(['auth'], [], { words: ['auth', 'status'], flags: ['-h', '--hostname', '-a', '--active'] }),
    entry(['alias']), entry(['extension']), entry(['extensions']), entry(['ext']), entry(['config', 'set']),
    entry(['config', 'get', 'oauth_token']), entry(['skill', 'install']), entry(['skill', 'add']),
    entry(['skills', 'add']), entry(['skills', 'install']), entry(['skill', 'update']), entry(['skills', 'update']),
    entry(['config', 'list']), entry(['config', 'ls']),
  ),
  supabase: list(
    entry(['login']), entry(['logout']), entry(['telemetry', 'enable']), entry(['telemetry', 'disable']),
  ),
  eas: list(
    entry(['login']), entry(['logout']), entry(['account:*'], [], { words: ['account:view'], flags: [] }),
    entry(['env:exec']), entry(['analytics']),
  ),
  vercel: list(
    entry(['login']), entry(['logout']), entry(['switch']), entry(['teams', 'switch']), entry(['team', 'switch']),
    entry(['teams', 'change']), entry(['team', 'change']), entry(['env', 'run']), entry(['sandbox', 'login']),
    entry(['sandbox', 'logout']), entry([], ['--token']), entry([], ['-t']), entry(['curl']), entry(['httpstat']),
    entry(['flags', 'sdk-keys', 'create']), entry(['flags', 'sdk-keys', 'add']), entry(['flags', 'override']),
    entry(['project', 'token']), entry(['projects', 'token']), entry(['ai-gateway', 'api-keys', 'create']),
    entry(['ai-gateway', 'setup']), entry(['blob', 'signed-token']), entry(['blob', 'presign']),
    entry(['global-config', 'tokens']), entry(['edge-config', 'tokens']), entry(['vcr', 'login']),
    entry(['traces', 'create']), entry(['signup']), entry(['tokens', 'create']), entry(['tokens', 'add']),
    entry(['connect', 'token']), entry(['mcp']), entry(['setup']), entry(['telemetry', 'enable']),
    entry(['telemetry', 'disable']), entry(['token-pass']), entry(['tokenpass']), entry(['upgrade']),
    entry(['version', 'use']), entry(['versions', 'use']), entry(['version', 'switch']),
    entry(['version', 'install']), entry(['versions', 'switch']), entry(['versions', 'install']),
    entry(['version', 'update']), entry(['versions', 'update']), entry(['version', 'upgrade']),
    entry(['versions', 'upgrade']), entry(['version', 'autoupdate', 'enable']),
    entry(['versions', 'autoupdate', 'enable']), entry(['version', 'autoupdate', 'disable']),
    entry(['versions', 'autoupdate', 'disable']), entry(['bisect'], ['--run']),
  ),
  flyctl: list(
    entry(['auth'], [], { words: ['auth', 'whoami'], flags: [] }), entry(['tokens', 'create']),
    entry(['tokens', 'attenuate']), entry(['tokens', 'debug']), entry(['ssh', 'issue']), entry([], ['-t']),
    entry([], ['--access-token']), entry(['trace', 'run']), entry(['mcp', 'add']), entry(['mcp', 'inspect']),
    entry(['mcp', 'remove']), entry(['mcp', 'server']), entry(['mcp', 'wrap']), entry(['wireguard', 'create']),
    entry(['wg', 'create']), entry(['setup']), entry(['skills', 'install']), entry(['skills', 'add']),
    entry(['skills', 'remove']), entry(['skills', 'rm']), entry(['skills', 'uninstall']), entry(['skills', 'update']),
    entry(['skills', 'upgrade']), entry(['settings']), entry(['version', 'upgrade']), entry(['version', 'update']),
  ),
  wrangler: list(
    entry(['login']), entry(['logout']), entry(['auth', 'token']), entry(['auth', 'keyring']),
    entry(['auth', 'create']), entry(['auth', 'delete']), entry(['auth', 'activate']), entry(['auth', 'deactivate']),
    entry(['containers', 'registries', 'credentials']), entry(['artifacts', 'repos', 'issue-token']),
    entry(['hyperdrive', 'planetscale', 'signature']), entry([], ['--install-skills']),
    entry([], ['--installSkills']),
  ),
  netlify: list(
    entry(['login']), entry(['logout']), entry(['switch']), entry(['dev:exec']), entry([], ['--auth']),
    entry(['git-credential']),
  ),
});

// For a person at a terminal: showing or writing a project's secrets or keys, linking or setting up a project or an
// integration, a shell into a deployed machine, sandbox or database, a new machine started with the app's secrets.
export const PERSON_FLOOR = Object.freeze({
  gh: list(
    entry(['codespace', 'cp']), entry(['cs', 'cp']), entry(['codespace', 'ssh']), entry(['cs', 'ssh']),
  ),
  supabase: list(
    entry(['projects', 'api-keys']), entry(['branches', 'get']), entry(['gen', 'keys']),
    entry(['gen', 'signing-key']), entry(['gen', 'bearer-jwt']), entry(['link']), entry(['encryption']),
    entry(['sso']), entry(['bootstrap']),
  ),
  eas: list(
    entry(['env:pull']), entry(['env:get'], ['--include-sensitive']), entry(['env:list'], ['--include-sensitive']),
    entry(['secret:*']), entry(['credentials']), entry(['credentials:*']), entry(['env:get']),
    entry(['integrations:asc:connect']), entry(['integrations:convex:connect']),
    entry(['integrations:posthog:connect']), entry(['integrations:supabase:connect']), entry(['project:init']),
    entry(['project:new']), entry(['workflow:ssh']), entry(['init']), entry(['new']),
  ),
  vercel: list(
    entry(['pull']), entry(['env', 'pull']), entry(['link']), entry(['sandbox']), entry(['deploy-hooks', 'create']),
    entry(['deploy-hooks', 'add']), entry(['deploy-hook', 'create']), entry(['deploy-hook', 'add']),
    entry(['install']), entry(['i']), entry(['integration', 'add']), entry(['integration', 'install']),
    entry(['env', 'list'], ['--json']), entry(['env', 'ls'], ['--json']), entry(['env', 'list'], ['--format']),
    entry(['env', 'ls'], ['--format']), entry(['env', 'list'], ['-F']), entry(['env', 'ls'], ['-F']),
    entry(['build'], ['--yes']), entry(['build'], ['-y']), entry(['build'], ['--deployment']),
  ),
  flyctl: list(
    entry(['ssh']), entry(['sftp']), entry(['console']), entry(['machine', 'exec']), entry(['machines', 'exec']),
    entry(['m', 'exec']), entry(['postgres', 'connect']), entry(['pg', 'connect']), entry(['mpg', 'connect']),
    entry(['redis', 'connect']), entry(['sprites', 'api']), entry(['sprite', 'api']), entry(['sprites', 'attach']),
    entry(['sprite', 'attach']), entry(['sprites', 'console']), entry(['sprites', 'c']), entry(['sprite', 'console']),
    entry(['sprite', 'c']), entry(['sprites', 'exec']), entry(['sprites', 'x']), entry(['sprite', 'exec']),
    entry(['sprite', 'x']), entry(['sprites', 'sessions', 'attach']), entry(['sprites', 'session', 'attach']),
    entry(['sprites', 's', 'attach']), entry(['sprite', 'sessions', 'attach']),
    entry(['sprite', 'session', 'attach']), entry(['sprite', 's', 'attach']), entry(['mpg', 'create']),
    entry(['redis', 'reset']), entry(['machine', 'run']), entry(['machines', 'run']), entry(['m', 'run']),
    entry(['postgres', 'create']), entry(['pg', 'create']), entry(['redis', 'create']), entry(['redis', 'status']),
    entry(['storage', 'create']), entry(['tigris', 'create']), entry(['extensions', 'storage', 'create']),
    entry(['extensions', 'tigris', 'create']), entry(['ext', 'storage', 'create']), entry(['ext', 'tigris', 'create']),
  ),
  wrangler: list(
    entry(['containers', 'ssh']),
  ),
  netlify: list(
    entry(['env:list']), entry(['env:get']), entry(['link']), entry(['clone']), entry(['curl']), entry(['init']),
  ),
});

// For a person at a terminal, and the person list scripts/cli.json ships with: deploying, publishing, promoting or
// rolling back; writing or deleting a secret; destroying, deleting, removing or restoring; a remote database or
// config write; starting or re-running a workflow; adding a credential; spending money; a command that keeps running
// with the token (a dev server that pulls the account, a log stream) or runs an agent with it; a debug flag that may
// print the token; a flag that sends the token to another host or copies the CLI's own env to the remote side.
export const PERSON_MINIMUM = Object.freeze({
  gh: list(
    entry(['secret', 'set']), entry(['secret', 'delete']), entry(['secret', 'remove']), entry(['variable', 'set']),
    entry(['variable', 'delete']), entry(['variable', 'remove']), entry(['release', 'create']),
    entry(['release', 'new']), entry(['release', 'edit']), entry(['release', 'delete']),
    entry(['release', 'delete-asset']), entry(['release', 'upload']), entry(['workflow', 'run']),
    entry(['run', 'rerun']), entry(['repo', 'delete']), entry(['repo', 'archive']), entry(['ssh-key', 'add']),
    entry(['ssh-key', 'delete']), entry(['gpg-key', 'add']), entry(['gpg-key', 'delete']),
    entry(['repo', 'deploy-key', 'add']), entry(['repo', 'deploy-key', 'delete']), entry(['codespace', 'delete']),
    entry(['cs', 'delete']), entry(['gist', 'delete']), entry(['issue', 'delete']), entry(['project', 'delete']),
    entry(['project', 'field-delete']), entry(['project', 'item-delete']), entry(['repo', 'autolink', 'delete']),
    entry(['repo', 'edit']), entry(['repo', 'rename']), entry(['repo', 'unarchive']), entry(['skill', 'publish']),
    entry(['skills', 'publish']), entry(['cache', 'delete']), entry(['run', 'delete']),
    entry(['workflow', 'disable']), entry(['workflow', 'enable']), entry(['copilot']), entry(['label', 'delete']),
    entry(['codespace', 'logs'], ['--follow']), entry(['cs', 'logs'], ['--follow']),
    entry(['codespace', 'logs'], ['-f']), entry(['cs', 'logs'], ['-f']),
  ),
  supabase: list(
    entry(['db', 'push']), entry(['db', 'reset']), entry(['db', 'dump']), entry(['db', 'pull']),
    entry(['db', 'query'], ['--remote']), entry(['db', 'query'], ['--linked']), entry(['db', 'query'], ['--db-url']),
    entry(['migration', 'up']), entry(['migrations', 'up']), entry(['migration', 'down']),
    entry(['migrations', 'down']), entry(['migration', 'repair']), entry(['migrations', 'repair']),
    entry(['secrets', 'set']), entry(['secrets', 'unset']), entry(['functions', 'deploy']),
    entry(['functions', 'delete']), entry(['config', 'push']), entry(['projects', 'delete']),
    entry(['branches', 'delete']), entry(['storage', 'rm']), entry(['backups', 'restore']),
    entry(['postgres-config', 'update']), entry(['network-restrictions', 'update']), entry(['domains', 'activate']),
    entry(['domains', 'delete']), entry(['feedback', 'delete']), entry(['network-bans', 'remove']),
    entry(['postgres-config', 'delete']), entry(['ssl-enforcement', 'update']),
    entry(['vanity-subdomains', 'activate']), entry(['vanity-subdomains', 'delete']), entry([], ['--profile']),
    entry([], ['--debug']), entry([], ['--log-level']),
  ),
  eas: list(
    entry(['submit']), entry(['build:submit']), entry(['update']), entry(['deploy']), entry(['worker:deploy']),
    entry(['deploy:*']), entry(['build'], ['--auto-submit']), entry(['build'], ['-s']), entry(['build'], ['--submit']),
    entry(['build'], ['--auto-submit-with-profile']), entry(['build:delete']), entry(['channel:edit']),
    entry(['channel:delete']), entry(['channel:rollout']), entry(['update:republish']),
    entry(['update:roll-back-to-embedded']), entry(['update:delete']), entry(['branch:delete']),
    entry(['env:create']), entry(['env:update']), entry(['env:delete']), entry(['metadata:push']),
    entry(['workflow:run']), entry(['channel:pause']), entry(['channel:protect']), entry(['channel:resume']),
    entry(['channel:unprotect']), entry(['device:delete']), entry(['env:push']), entry(['env:set']),
    entry(['integrations:convex:project:delete']), entry(['integrations:convex:team:delete']),
    entry(['integrations:convex:team:invite']), entry(['project:delete']), entry(['simulator:control:connection']),
    entry(['simulator:egress']), entry(['sim:egress']), entry(['submit:retry']), entry(['update:embedded:delete']),
    entry(['update:edit']), entry(['update:revert-update-rollout']), entry(['update:rollback']),
    entry(['webhook:delete']), entry(['go']), entry(['branch:publish']), entry(['simulator:logs'], ['--follow']),
    entry(['sim:logs'], ['--follow']), entry(['simulator:logs'], ['-f']), entry(['sim:logs'], ['-f']),
    entry(['worker:alias']), entry(['worker:alias:delete']), entry(['worker:delete']),
  ),
  vercel: list(
    entry(['deploy']), entry(['promote']), entry(['rollback']), entry(['redeploy']), entry(['alias', 'set']),
    entry(['aliases', 'set']), entry(['ln', 'set']), entry(['alias', 'rm']), entry(['alias', 'remove']),
    entry(['aliases', 'remove']), entry(['ln', 'remove']), entry(['aliases', 'rm']), entry(['ln', 'rm']),
    entry(['env', 'add']), entry(['env', 'rm']), entry(['env', 'remove']), entry(['remove']), entry(['rm']),
    entry(['domains', 'rm']), entry(['domains', 'remove']), entry(['domain', 'remove']), entry(['domain', 'rm']),
    entry(['domains', 'buy']), entry(['domain', 'buy']), entry(['certs', 'rm']), entry(['dns', 'rm']),
    entry(['project', 'rm']), entry(['project', 'remove']), entry(['projects', 'rm']), entry(['projects', 'remove']),
    entry(['dev']), entry(['develop']), entry([], ['--prod']), entry([], ['--prebuilt']), entry(['ci', 'rerun']),
    entry(['rolling-release', 'update']), entry(['rr', 'update']), entry(['rolling-release', 'start']),
    entry(['rr', 'start']), entry(['rolling-release', 'approve']), entry(['rr', 'approve']),
    entry(['rolling-release', 'complete']), entry(['rr', 'complete']), entry(['templates', 'deploy']),
    entry(['cache', 'purge']), entry(['cache', 'invalidate']), entry(['cache', 'dangerously-delete']),
    entry(['deploy-hooks', 'delete']), entry(['deploy-hook', 'delete']), entry(['deploy-hooks', 'rm']),
    entry(['deploy-hooks', 'del']), entry(['deploy-hooks', 'remove']), entry(['deploy-hook', 'rm']),
    entry(['deploy-hook', 'del']), entry(['deploy-hook', 'remove']), entry(['env', 'update']),
    entry(['flags', 'delete']), entry(['flags', 'rm']), entry(['flags', 'del']), entry(['flags', 'remove']),
    entry(['flags', 'rules', 'remove']), entry(['flags', 'rules', 'rm']), entry(['flags', 'targets', 'remove']),
    entry(['flags', 'targets', 'rm']), entry(['flags', 'segments', 'delete']), entry(['flags', 'segments', 'rm']),
    entry(['flags', 'segments', 'del']), entry(['flags', 'segments', 'remove']),
    entry(['flags', 'entities', 'delete']), entry(['flags', 'entities', 'rm']), entry(['flags', 'entities', 'del']),
    entry(['flags', 'entities', 'remove']), entry(['flags', 'labels', 'remove']), entry(['flags', 'labels', 'rm']),
    entry(['flags', 'sdk-keys', 'revoke']), entry(['flags', 'sdk-keys', 'remove']),
    entry(['flags', 'sdk-keys', 'rm']), entry(['flags', 'connections', 'remove']),
    entry(['flags', 'connections', 'rm']), entry(['git', 'connect']), entry(['git', 'disconnect']),
    entry(['microfrontends', 'remove-from-group']), entry(['mf', 'remove-from-group']),
    entry(['microfrontends', 'delete-group']), entry(['mf', 'delete-group']), entry(['project', 'buy']),
    entry(['projects', 'buy']), entry(['project', 'cancel']), entry(['projects', 'cancel']),
    entry(['project', 'protection', 'enable']), entry(['projects', 'protection', 'enable']),
    entry(['project', 'protection', 'disable']), entry(['projects', 'protection', 'disable']),
    entry(['project', 'pause']), entry(['projects', 'pause']), entry(['project', 'resume']),
    entry(['projects', 'resume']), entry(['project', 'unpause']), entry(['projects', 'unpause']),
    entry(['project', 'update']), entry(['projects', 'update']), entry(['project', 'set']),
    entry(['projects', 'set']), entry(['project', 'rename']), entry(['projects', 'rename']),
    entry(['project', 'delete']), entry(['projects', 'delete']), entry(['project', 'del']),
    entry(['projects', 'del']), entry(['certs', 'delete']), entry(['cert', 'delete']), entry(['certs', 'del']),
    entry(['certs', 'remove']), entry(['cert', 'rm']), entry(['cert', 'del']), entry(['cert', 'remove']),
    entry(['dns', 'remove']), entry(['domains', 'move']), entry(['domain', 'move']),
    entry(['domains', 'transfer-in']), entry(['domain', 'transfer-in']), entry(['domains', 'renew']),
    entry(['domain', 'renew']), entry(['redirects', 'remove']), entry(['redirect', 'remove']),
    entry(['redirects', 'rm']), entry(['redirect', 'rm']), entry(['redirects', 'promote']),
    entry(['redirect', 'promote']), entry(['redirects', 'restore']), entry(['redirect', 'restore']),
    entry(['routes', 'remove']), entry(['routes', 'rm']), entry(['routes', 'delete']), entry(['routes', 'publish']),
    entry(['routes', 'restore']), entry(['ai-gateway', 'api-keys', 'revoke']),
    entry(['ai-gateway', 'api-keys', 'remove']), entry(['ai-gateway', 'api-keys', 'rm']),
    entry(['ai-gateway', 'api-keys', 'delete']), entry(['ai-gateway', 'budgets', 'remove']),
    entry(['ai-gateway', 'budgets', 'rm']), entry(['ai-gateway', 'budgets', 'delete']),
    entry(['ai-gateway', 'rules', 'remove']), entry(['ai-gateway', 'rules', 'rm']),
    entry(['ai-gateway', 'rules', 'delete']), entry(['ai-gateway', 'virtual-models', 'delete']),
    entry(['ai-gateway', 'virtual-models', 'rm']), entry(['ai-gateway', 'virtual-models', 'del']),
    entry(['ai-gateway', 'virtual-models', 'remove']), entry(['ai-gateway', 'virtual-models', 'restore']),
    entry(['ai-gateway', 'private-inference', 'providers', 'delete']),
    entry(['ai-gateway', 'private-inference', 'providers', 'rm']),
    entry(['ai-gateway', 'private-inference', 'providers', 'del']),
    entry(['ai-gateway', 'private-inference', 'models', 'delete']),
    entry(['ai-gateway', 'private-inference', 'models', 'rm']),
    entry(['ai-gateway', 'private-inference', 'models', 'del']), entry(['blob', 'delete']), entry(['blob', 'rm']),
    entry(['blob', 'del']), entry(['blob', 'remove']), entry(['blob', 'delete-store']),
    entry(['blob', 'empty-store']), entry(['crons', 'run']), entry(['cron', 'run']), entry(['daemons', 'scale']),
    entry(['daemon', 'scale']), entry(['drives', 'delete']), entry(['drives', 'rm']), entry(['drives', 'del']),
    entry(['drives', 'remove']), entry(['global-config', 'update']), entry(['edge-config', 'update']),
    entry(['global-config', 'delete']), entry(['edge-config', 'delete']), entry(['global-config', 'rm']),
    entry(['global-config', 'del']), entry(['global-config', 'remove']), entry(['edge-config', 'rm']),
    entry(['edge-config', 'del']), entry(['edge-config', 'remove']), entry(['networking', 'privatelink', 'delete']),
    entry(['networking', 'privatelink', 'rm']), entry(['networking', 'privatelink', 'del']),
    entry(['schedules', 'invoke']), entry(['schedules', 'delete']), entry(['schedules', 'rm']),
    entry(['schedules', 'del']), entry(['storage', 'delete']), entry(['storage', 'rm']), entry(['storage', 'del']),
    entry(['vcr', 'delete']), entry(['vcr', 'rm']), entry(['vcr', 'del']), entry(['vcr', 'remove']),
    entry(['vcr', 'image', 'delete']), entry(['vcr', 'images', 'delete']), entry(['vcr', 'image', 'rm']),
    entry(['vcr', 'image', 'del']), entry(['vcr', 'image', 'remove']), entry(['vcr', 'permissions', 'remove']),
    entry(['vcr', 'permission', 'remove']), entry(['vcr', 'permissions', 'rm']), entry(['comments', 'delete']),
    entry(['comments', 'rm']), entry(['comments', 'del']), entry(['drains', 'delete']), entry(['drain', 'delete']),
    entry(['drains', 'rm']), entry(['drains', 'del']), entry(['drain', 'rm']), entry(['drain', 'del']),
    entry(['firewall', 'publish']), entry(['firewall', 'rules', 'remove']), entry(['firewall', 'rules', 'rm']),
    entry(['firewall', 'rules', 'delete']), entry(['firewall', 'system-bypass', 'remove']),
    entry(['firewall', 'system-bypass', 'rm']), entry(['firewall', 'attack-mode', 'enable']),
    entry(['firewall', 'attack-mode', 'disable']), entry(['firewall', 'system-mitigations', 'pause']),
    entry(['firewall', 'system-mitigations', 'resume']), entry(['kms', 'import']), entry(['kms', 'delete']),
    entry(['kms', 'rm']), entry(['kms', 'del']), entry(['kms', 'remove']), entry(['kms', 'import-key']),
    entry(['kms', 'remove-grant']), entry(['kms', 'rm-grant']), entry(['kms', 'delete-grant']),
    entry(['monitors', 'remove']), entry(['monitors', 'rm']), entry(['monitors', 'delete']),
    entry(['traces', 'config', 'remove']), entry(['traces', 'config', 'rm']), entry(['traces', 'config', 'delete']),
    entry(['webhooks', 'delete']), entry(['webhook', 'delete']), entry(['webhooks', 'rm']),
    entry(['webhooks', 'del']), entry(['webhooks', 'remove']), entry(['webhook', 'rm']), entry(['webhook', 'del']),
    entry(['webhook', 'remove']), entry(['billing', 'budgets', 'remove']), entry(['billing', 'budget', 'remove']),
    entry(['billing', 'budgets', 'rm']), entry(['billing', 'budgets', 'delete']),
    entry(['billing', 'budgets', 'disable']), entry(['buy']), entry(['teams', 'invite']), entry(['team', 'invite']),
    entry(['tokens', 'revoke']), entry(['tokens', 'remove']), entry(['tokens', 'rm']), entry(['tokens', 'delete']),
    entry(['connect', 'delete']), entry(['connect', 'rm']), entry(['connect', 'del']), entry(['connect', 'remove']),
    entry(['connect', 'revoke-tokens']), entry(['integration', 'resource', 'delete']),
    entry(['integration', 'resource', 'rm']), entry(['integration', 'resource', 'del']),
    entry(['integration', 'resource', 'remove']), entry(['integration', 'remove']), entry(['integration', 'rm']),
    entry(['connect', 'create']), entry(['ci', 'logs'], ['--follow']), entry(['ci', 'logs'], ['-f']),
    entry([], ['--api']),
  ),
  flyctl: list(
    entry(['deploy']), entry(['launch']), entry(['secrets', 'set']), entry(['secrets', 'unset']),
    entry(['secrets', 'import']), entry(['secrets', 'deploy']), entry(['apps', 'destroy']), entry(['apps', 'delete']),
    entry(['apps', 'remove']), entry(['apps', 'rm']), entry(['app', 'destroy']), entry(['app', 'delete']),
    entry(['app', 'remove']), entry(['app', 'rm']), entry(['destroy']), entry(['scale']),
    entry(['machine', 'destroy']), entry(['machine', 'remove']), entry(['machine', 'rm']),
    entry(['machines', 'remove']), entry(['machines', 'rm']), entry(['m', 'destroy']), entry(['m', 'remove']),
    entry(['m', 'rm']), entry(['machines', 'destroy']), entry(['volumes', 'destroy']), entry(['volumes', 'delete']),
    entry(['volumes', 'rm']), entry(['volume', 'destroy']), entry(['volume', 'delete']), entry(['volume', 'rm']),
    entry(['vol', 'destroy']), entry(['vol', 'delete']), entry(['vol', 'rm']), entry(['v', 'destroy']),
    entry(['v', 'delete']), entry(['v', 'rm']), entry(['tokens', 'revoke']), entry(['logs']), entry(['move']),
    entry(['apps', 'move']), entry(['app', 'move']), entry(['machine', 'api-proxy']),
    entry(['machines', 'api-proxy']), entry(['m', 'api-proxy']), entry(['machine', 'update']),
    entry(['machines', 'update']), entry(['m', 'update']), entry(['sprites', 'checkpoint', 'delete']),
    entry(['sprites', 'checkpoint', 'rm']), entry(['sprites', 'checkpoints', 'delete']),
    entry(['sprites', 'checkpoints', 'rm']), entry(['sprite', 'checkpoint', 'delete']),
    entry(['sprite', 'checkpoint', 'rm']), entry(['sprite', 'checkpoints', 'delete']),
    entry(['sprite', 'checkpoints', 'rm']), entry(['sprites', 'checkpoint', 'restore']),
    entry(['sprites', 'checkpoints', 'restore']), entry(['sprite', 'checkpoint', 'restore']),
    entry(['sprite', 'checkpoints', 'restore']), entry(['sprites', 'destroy']), entry(['sprites', 'delete']),
    entry(['sprites', 'rm']), entry(['sprite', 'destroy']), entry(['sprite', 'delete']), entry(['sprite', 'rm']),
    entry(['sprites', 'proxy']), entry(['sprite', 'proxy']), entry(['sprites', 'restore']),
    entry(['sprite', 'restore']), entry(['certs', 'import']), entry(['certs', 'remove']), entry(['certs', 'delete']),
    entry(['image', 'update']), entry(['img', 'update']), entry(['ips', 'release']), entry(['ip', 'release']),
    entry(['volumes', 'extend']), entry(['volume', 'extend']), entry(['vol', 'extend']), entry(['v', 'extend']),
    entry(['volumes', 'update']), entry(['volume', 'update']), entry(['vol', 'update']), entry(['v', 'update']),
    entry(['mcp', 'destroy']), entry(['mcp', 'launch']), entry(['mcp', 'logs']), entry(['mcp', 'proxy']),
    entry(['ping']), entry(['proxy']), entry(['wireguard', 'remove']), entry(['wg', 'remove']),
    entry(['consul', 'attach']), entry(['consul', 'detach']), entry(['extensions', 'arcjet', 'destroy']),
    entry(['ext', 'arcjet', 'destroy']), entry(['extensions', 'kubernetes', 'destroy']),
    entry(['extensions', 'kubernetes', 'rm']), entry(['extensions', 'k8s', 'destroy']),
    entry(['extensions', 'k8s', 'rm']), entry(['ext', 'kubernetes', 'destroy']), entry(['ext', 'kubernetes', 'rm']),
    entry(['ext', 'k8s', 'destroy']), entry(['ext', 'k8s', 'rm']), entry(['extensions', 'sentry', 'destroy']),
    entry(['ext', 'sentry', 'destroy']), entry(['extensions', 'storage', 'destroy']),
    entry(['extensions', 'tigris', 'destroy']), entry(['ext', 'storage', 'destroy']),
    entry(['ext', 'tigris', 'destroy']), entry(['extensions', 'vector', 'destroy']),
    entry(['ext', 'vector', 'destroy']), entry(['extensions', 'wafris', 'destroy']),
    entry(['extensions', 'waf', 'destroy']), entry(['ext', 'wafris', 'destroy']), entry(['ext', 'waf', 'destroy']),
    entry(['mpg', 'attach']), entry(['mpg', 'destroy']), entry(['mpg', 'delete']), entry(['mpg', 'remove']),
    entry(['mpg', 'rm']), entry(['mpg', 'proxy']), entry(['mpg', 'restore']), entry(['mpg', 'users', 'delete']),
    entry(['mpg', 'users', 'remove']), entry(['mpg', 'users', 'rm']), entry(['mpg', 'users', 'del']),
    entry(['mpg', 'user', 'delete']), entry(['mpg', 'user', 'remove']), entry(['mpg', 'user', 'rm']),
    entry(['mpg', 'user', 'del']), entry(['mpg', 'users', 'set-role']), entry(['mpg', 'users', 'update-role']),
    entry(['mpg', 'user', 'set-role']), entry(['mpg', 'user', 'update-role']), entry(['postgres', 'attach']),
    entry(['pg', 'attach']), entry(['postgres', 'backup', 'config', 'update']),
    entry(['postgres', 'backups', 'config', 'update']), entry(['pg', 'backup', 'config', 'update']),
    entry(['pg', 'backups', 'config', 'update']), entry(['postgres', 'backup', 'enable']),
    entry(['postgres', 'backups', 'enable']), entry(['pg', 'backup', 'enable']), entry(['pg', 'backups', 'enable']),
    entry(['postgres', 'backup', 'restore']), entry(['postgres', 'backups', 'restore']),
    entry(['pg', 'backup', 'restore']), entry(['pg', 'backups', 'restore']), entry(['postgres', 'config', 'update']),
    entry(['pg', 'config', 'update']), entry(['postgres', 'detach']), entry(['pg', 'detach']),
    entry(['postgres', 'failover']), entry(['pg', 'failover']), entry(['postgres', 'import']),
    entry(['pg', 'import']), entry(['redis', 'destroy']), entry(['redis', 'delete']), entry(['redis', 'proxy']),
    entry(['storage', 'destroy']), entry(['tigris', 'destroy']), entry(['orgs', 'delete']), entry(['orgs', 'invite']),
    entry(['orgs', 'remove']), entry(['orgs', 'replay-sources', 'remove']), entry(['agent', 'restart']),
    entry(['agent', 'run']), entry(['agent', 'daemon-start']), entry(['agent', 'start']),
    entry(['sprites', 'list'], ['--watch']), entry(['sprites', 'ls'], ['--watch']),
    entry(['sprite', 'list'], ['--watch']), entry(['sprite', 'ls'], ['--watch']), entry(['sprites', 'list'], ['-w']),
    entry(['sprites', 'ls'], ['-w']), entry(['sprite', 'list'], ['-w']), entry(['sprite', 'ls'], ['-w']),
  ),
  wrangler: list(
    entry(['deploy']), entry(['publish']), entry(['versions', 'deploy']), entry(['versions', 'secret', 'put']),
    entry(['versions', 'secret', 'bulk']), entry(['versions', 'secret', 'delete']), entry(['rollback']),
    entry(['delete']), entry(['secret', 'put']), entry(['secret', 'delete']), entry(['secret', 'bulk']),
    entry(['d1', 'execute'], ['--remote']), entry(['d1', 'migrations', 'apply'], ['--remote']),
    entry(['d1', 'delete']), entry(['kv', 'namespace', 'delete']), entry(['r2', 'bucket', 'delete']),
    entry(['pages', 'deploy']), entry(['pages', 'deployment', 'create']), entry(['pages', 'publish']),
    entry(['pages', 'secret', 'put']), entry(['pages', 'secret', 'bulk']), entry(['pages', 'secret', 'delete']),
    entry(['triggers', 'deploy']), entry(['tail']), entry(['dev'], ['--remote']), entry(['dev'], ['-r']),
    entry(['email', 'routing', 'rules', 'delete']), entry(['email', 'routing', 'addresses', 'delete']),
    entry(['agent-memory', 'namespace', 'delete']), entry(['ai-search', 'delete']),
    entry(['ai-search', 'namespace', 'delete']), entry(['containers', 'delete']),
    entry(['containers', 'registries', 'configure']), entry(['containers', 'registries', 'delete']),
    entry(['containers', 'images', 'delete']), entry(['dispatch-namespace', 'delete']),
    entry(['flagship', 'apps', 'delete']), entry(['flagship', 'apps', 'rm']),
    entry(['flagship', 'flags', 'rules', 'delete']), entry(['flagship', 'flags', 'delete']),
    entry(['flagship', 'flags', 'rm']), entry(['pages', 'project', 'delete']), entry(['pages', 'deployment', 'tail']),
    entry(['pages', 'deployment', 'delete']), entry(['preview', 'delete']), entry(['preview', 'secret', 'put']),
    entry(['preview', 'secret', 'delete']), entry(['preview', 'secret', 'bulk']),
    entry(['preview', 'base-config', 'secret', 'put']), entry(['preview', 'base-config', 'secret', 'delete']),
    entry(['preview', 'base-config', 'secret', 'bulk']), entry(['queues', 'delete']),
    entry(['queues', 'consumer', 'remove']), entry(['queues', 'consumer', 'http', 'remove']),
    entry(['queues', 'consumer', 'worker', 'remove']), entry(['queues', 'purge']),
    entry(['queues', 'subscription', 'delete']), entry(['vpc', 'service', 'delete']), entry(['workflows', 'delete']),
    entry(['workflows', 'trigger']), entry(['workflows', 'instances', 'delete']),
    entry(['artifacts', 'repos', 'delete']), entry(['basin', 'pipelines', 'delete']),
    entry(['basin', 'pipelines', 'streams', 'delete']), entry(['basin', 'pipelines', 'sinks', 'delete']),
    entry(['d1', 'export']), entry(['d1', 'time-travel', 'restore']), entry(['hyperdrive', 'create']),
    entry(['hyperdrive', 'delete']), entry(['hyperdrive', 'update']), entry(['k2', 'streams', 'delete']),
    entry(['kv', 'key', 'put']), entry(['kv', 'key', 'delete']), entry(['kv', 'bulk', 'put']),
    entry(['kv', 'bulk', 'delete']), entry(['r2', 'object', 'delete']),
    entry(['r2', 'bucket', 'notification', 'delete']), entry(['r2', 'bucket', 'domain', 'remove']),
    entry(['r2', 'bucket', 'lifecycle', 'remove']), entry(['r2', 'bucket', 'cors', 'delete']),
    entry(['r2', 'bucket', 'lock', 'remove']), entry(['secrets-store', 'store', 'delete']),
    entry(['secrets-store', 'secret', 'create']), entry(['secrets-store', 'secret', 'update']),
    entry(['secrets-store', 'secret', 'delete']), entry(['secrets-store', 'secret', 'duplicate']),
    entry(['vectorize', 'delete']), entry(['vectorize', 'delete-vectors']),
    entry(['vectorize', 'delete-metadata-index']), entry(['cert', 'upload']), entry(['cert', 'delete']),
    entry(['mtls-certificate', 'upload']), entry(['mtls-certificate', 'delete']), entry(['tunnel', 'delete']),
    entry(['tunnel', 'run']), entry(['turnstile', 'widget', 'delete']), entry([], ['--env-file']),
    entry([], ['--envFile']), entry(['versions', 'upload'], ['--secrets-file']),
    entry(['versions', 'upload'], ['--secretsFile']), entry(['preview'], ['--secrets-file']),
    entry(['preview'], ['--secretsFile']),
  ),
  netlify: list(
    entry(['deploy'], ['--prod']), entry(['deploy'], ['-p']), entry(['deploy'], ['--prod-if-unlocked']),
    entry(['deploy'], ['--trigger']), entry(['env:set']), entry(['env:unset']), entry(['env:delete']),
    entry(['env:remove']), entry(['env:import']), entry(['env:clone']), entry(['env:migrate']),
    entry(['sites:delete']), entry(['blobs:set']), entry(['blob:set']), entry(['blobs:delete']),
    entry(['blob:delete']), entry(['dev']), entry(['develop']), entry(['functions:serve']), entry(['function:serve']),
    entry(['serve']), entry(['logs'], ['--follow']), entry(['log'], ['--follow']), entry(['logs'], ['-f']),
    entry(['log'], ['-f']), entry([], ['--debug']),
  ),
});

// Every command and alias vercel --help lists. vercel reads any other first word as a folder to deploy, so a call
// whose first word is not one of these deploys (the bare form).
export const SUBCOMMANDS = Object.freeze({
  vercel: Object.freeze([
    'deploy', 'bisect', 'build', 'ci', 'curl', 'dev', 'develop', 'httpstat', 'init', 'inspect', 'list', 'ls',
    'promote', 'redeploy', 'remove', 'rm', 'rollback', 'rolling-release', 'rr', 'templates', 'cache', 'deploy-hooks',
    'deploy-hook', 'env', 'environments', 'environment', 'targets', 'target', 'flags', 'git', 'link',
    'microfrontends', 'mf', 'open', 'project', 'projects', 'pull', 'alias', 'aliases', 'ln', 'certs', 'cert', 'dns',
    'domains', 'domain', 'redirects', 'redirect', 'routes', 'ai-gateway', 'blob', 'crons', 'cron', 'daemons',
    'daemon', 'drives', 'global-config', 'edge-config', 'networking', 'sandbox', 'schedules', 'storage', 'vcr',
    'activity', 'agent-runs', 'alerts', 'comments', 'drains', 'drain', 'firewall', 'health', 'status-page', 'kms',
    'logs', 'log', 'metrics', 'monitors', 'security', 'traces', 'webhooks', 'webhook', 'billing', 'buy', 'login',
    'logout', 'organizations', 'organization', 'pricing', 'signup', 'switch', 'teams', 'team', 'tokens', 'whoami',
    'agent', 'api', 'changelog', 'connect', 'docs', 'doctor', 'dr', 'feedback', 'help', 'install', 'i', 'integration',
    'kb', 'mcp', 'setup', 'skills', 'telemetry', 'token-pass', 'tokenpass', 'upgrade', 'version', 'versions',
  ]),
});

// One pass over args. Before a literal --: --name and --name=v are the flag --name; -xyz (one dash, longer than 1) is
// the flags -x -y -z; - alone is a positional. The -- itself counts as a flag for adjacency, enters no flag set, and the
// positionals after it are never values. A positional right after a flag may be that flag's value (afterFlag).
function tokenize(args) {
  const flags = new Set();
  const tokens = [];
  let ended = false;
  for (const a of args) {
    if (!ended && a === '--') { ended = true; tokens.push({ flag: true }); continue; }
    if (!ended && a.startsWith('--')) { flags.add(a.split('=')[0]); tokens.push({ flag: true }); continue; }
    if (!ended && a.startsWith('-') && a.length > 1) { for (const c of a.slice(1)) flags.add(`-${c}`); tokens.push({ flag: true }); continue; }
    const prev = tokens[tokens.length - 1];
    tokens.push({ flag: false, word: a, afterFlag: !ended && prev !== undefined && prev.flag });
  }
  return { flags, tokens };
}
const wordIs = (w, token) => (w.endsWith('*') ? token.startsWith(w.slice(0, -1)) : token === w);
// Every entry flag present; the words found in order, where only flags and possible values come before the first
// word, and only possible values (and flags) sit between two words.
function matches(e, tok) {
  if (!e.flags.every((f) => tok.flags.has(f))) return false;
  if (e.words.length === 0) return true;
  const walk = (wi, from) => {
    for (let i = from; i < tok.tokens.length; i += 1) {
      const t = tok.tokens[i];
      if (t.flag) continue;
      if (wordIs(e.words[wi], t.word) && (wi + 1 === e.words.length || walk(wi + 1, i + 1))) return true;
      if (!t.afterFlag) return false;
    }
    return false;
  };
  return walk(0, 0);
}
// An allow exception holds only when every flag is one it names and the positionals that are not possible values are
// exactly its words.
function allowed(allow, tok) {
  if (![...tok.flags].every((f) => allow.flags.includes(f))) return false;
  const words = tok.tokens.filter((t) => !t.flag && !t.afterFlag).map((t) => t.word);
  return words.length === allow.words.length && words.every((w, i) => w === allow.words[i]);
}
// Help only: no literal -- anywhere, and the one flag token is a literal --help that ends args; for a CLI with a
// SUBCOMMANDS list the first positional, if any, is a known subcommand (else the call is bare). Nothing follows the
// --help and no flag can take it as a value, so the CLI prints help and runs nothing.
function helpOnly(cli, args) {
  if (args.length === 0 || args[args.length - 1] !== '--help' || args.includes('--')) return false;
  const rest = args.slice(0, -1);
  if (rest.some((a) => a.startsWith('-') && a.length > 1)) return false;
  return !Object.hasOwn(SUBCOMMANDS, cli) || rest.length === 0 || SUBCOMMANDS[cli].includes(rest[0]);
}

// A row named constructor or toString must never reach Object.prototype.
const own = (map, cli) => (Object.hasOwn(map, cli) ? map[cli] : []);
const label = (e) => [...e.words, ...e.flags].join(' ');

// The bare form of a CLI with a SUBCOMMANDS list: its first positional is absent, may be a flag's value, or is no
// known subcommand. Only flags of the row's flags-only free entries with no positional (vercel --version) are not bare.
function isBare(cli, tok, row) {
  if (!Object.hasOwn(SUBCOMMANDS, cli)) return false;
  const first = tok.tokens.find((t) => !t.flag);
  if (first === undefined && tok.flags.size > 0) {
    const freeFlags = row.free.filter((e) => e.words.length === 0).flatMap((e) => e.flags);
    if ([...tok.flags].every((f) => freeFlags.includes(f))) return false;
  }
  return first === undefined || first.afterFlag || !SUBCOMMANDS[cli].includes(first.word);
}

/**
 * How a call runs: refused for everyone, person-only, free (the placeholder token, no store read) or with the token.
 * The floors come first, then a bare call the row refuses, then a help-only call, then the person lists, then the
 * bare form, then the row's free entries. The row can add to every list here and lower none of them.
 * @returns {{ kind: 'refuse' | 'person', why: string } | { kind: 'free' } | { kind: 'token' }}
 */
export function classify(cli, args, row) {
  const tok = tokenize(args);
  const hit = (entries) => entries.find((e) => matches(e, tok) && !(e.allow && allowed(e.allow, tok)));
  const refused = hit(own(FLOOR, cli)) ?? hit(row.refuse);
  if (refused !== undefined) return { kind: 'refuse', why: label(refused) };
  const bare = isBare(cli, tok, row);
  if (bare && row.bare === 'refuse') return { kind: 'refuse', why: BARE };
  if (helpOnly(cli, args)) return { kind: 'free' };
  const person = hit(own(PERSON_FLOOR, cli)) ?? hit(own(PERSON_MINIMUM, cli)) ?? hit(row.person);
  if (person !== undefined) return { kind: 'person', why: label(person) };
  if (bare) return { kind: 'person', why: BARE };
  return hit(row.free) === undefined ? { kind: 'token' } : { kind: 'free' };
}

/**
 * Whether a person-only command may run: never from Claude's shell (the marker present, even empty), never with
 * stderr not a terminal (in Git Bash a stderr redirect or a Git for Windows older than 2.47; that case gets its own
 * hint). stdin and stdout are not looked at, so a redirect or a pipe of either keeps working.
 * @returns {{ ok: true } | { ok: false, reason: 'claude' | 'no-terminal' | 'mintty' }}
 */
export function personGate({ env, stderrIsTTY, platform }) {
  if (env.CLAUDE_CODE_CHILD_SESSION !== undefined) return { ok: false, reason: 'claude' };
  if (platform === 'win32' && typeof env.MSYSTEM === 'string' && env.MSYSTEM !== '' && !stderrIsTTY) {
    return { ok: false, reason: 'mintty' };
  }
  if (!stderrIsTTY) return { ok: false, reason: 'no-terminal' };
  return { ok: true };
}

// bare other than "token" needs a SUBCOMMANDS list to tell a subcommand from a deploy target.
function checkBare(table) {
  for (const [name, row] of Object.entries(table.clis)) {
    if (row.bare !== 'token' && !Object.hasOwn(SUBCOMMANDS, name)) {
      throw new SetupError(`scripts/cli.json: clis.${name}.bare: only "token" is allowed for ${name}`);
    }
  }
}

// Each row's item and its state; a read value is dropped here and never printed.
function listing(table) {
  const lines = [];
  for (const [name, row] of Object.entries(table.clis)) {
    if (row.item === null) {
      lines.push(`${name} item not set`);
      continue;
    }
    const r = readToken(row);
    if (r.ok) lines.push(`${name} item ${row.item}: stored`);
    else if (r.reason === 'missing') lines.push(`${name} item ${row.item}: missing`, ...storeHint(name, row, r).slice(1));
    else lines.push(`${name} item ${row.item}: cannot read (${r.detail})`);
  }
  return lines;
}

function say(line, code) {
  process.stderr.write(`cli: ${line}\n`);
  return code;
}

// The person types the token into a hidden prompt; it goes to the store and nowhere else.
async function store(table, args) {
  if (args.length !== 1) return say('usage: node scripts/cli.mjs --store <cli>', EXIT.setup);
  const { cli, row } = rowFor(table, args[0]);
  const gate = personGate({ env: process.env, stderrIsTTY: process.stderr.isTTY === true, platform: process.platform });
  if (!gate.ok) return say(gate.reason === 'mintty' ? MINTTY : `${PERSON_ONLY} (--store ${cli})`, EXIT.person);
  // A prompt on a pipe or a file could neither hide the value nor be answered by the person.
  if (process.stdin.isTTY !== true) return say('the store prompt needs a terminal', EXIT.setup);
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    for (const line of ['on this OS store it with:', ...storeSteps(cli, row)]) say(line);
    return EXIT.setup;
  }
  // Node's stream debug log prints each chunk read from the terminal, the typed token with it.
  if (process.env.NODE_DEBUG) {
    say('cannot write the token store (NODE_DEBUG is set)');
    return say("unset NODE_DEBUG and run it again: Node's debug output prints what is typed", EXIT.unavailable);
  }
  const value = await promptHidden(process.stdin, `cli: type or paste the ${cli} token for "${row.item}", then Enter `
    + '(nothing is shown): ');
  if (value === null) return 130;
  // The Windows write and its read back each start PowerShell, which can take seconds; a value refused first (a
  // Ctrl+V, the length) is told without it.
  if (process.platform === 'win32' && valueProblem(value) === null && value.length <= WIN_BLOB_CHARS) {
    say('storing the token and reading it back');
  }
  const r = storeToken(cli, row, value);
  for (const line of r.lines) say(line);
  return r.ok ? 0 : EXIT[r.reason];
}

async function main(args) {
  // The repo is the folder above scripts/; a call from anywhere else would read another project's table.
  const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  if (!isUnder(process.cwd(), repo)) return say(`cd ${slash(repo)} first`, EXIT.setup);
  const table = loadTable(repo);
  checkBare(table);
  if (args.length === 0) {
    process.stdout.write(listing(table).map((l) => `cli: ${l}\n`).join(''));
    return 0;
  }
  if (args[0] === '--store') return store(table, args.slice(1));
  const { cli, row } = rowFor(table, args[0]);
  const rest = args.slice(1);
  const c = classify(cli, rest, row);
  if (c.kind === 'refuse') return say(`refused for everyone: ${cli} ${c.why}`, EXIT.refused);
  if (c.kind === 'person') {
    const gate = personGate({ env: process.env, stderrIsTTY: process.stderr.isTTY === true, platform: process.platform });
    if (!gate.ok) return say(gate.reason === 'mintty' ? MINTTY : `${PERSON_ONLY} (${cli} ${c.why})`, EXIT.person);
  }
  let value = placeholderFor(cli);
  if (c.kind !== 'free') {
    const r = readToken(row);
    if (!r.ok) {
      for (const line of storeHint(cli, row, r)) say(line);
      return r.reason === 'missing' ? EXIT.missing : EXIT.unavailable;
    }
    value = r.value;
  }
  const known = Object.hasOwn(CATALOG, cli);
  // gh and flyctl install outside node_modules: a node_modules/.bin file of that name is never run for them.
  const trusted = known && CATALOG[cli].trusted;
  let env = childEnv(cli, row, process.env, value);
  const dotBin = path.join(repo, 'node_modules', '.bin');
  if (!trusted && existsSync(dotBin)) env = withPathFirst(env, dotBin);
  return run([known ? CATALOG[cli].bin : cli, ...rest], { env, cwd: process.cwd(), stdio: 'inherit', trusted });
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(err?.name === 'SetupError' ? `cli: ${err.message}\n` : `cli: ${err?.stack ?? err}\n`);
    process.exitCode = 2;
  }
}
