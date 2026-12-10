# Account CLI wrapper — stage 4 and overlay

Stage 4 step 6 places it first ('Account CLI wrapper' of `reference/baseline-scaffold.md`); overlay T3 adds it. Always on: never asked, no declined branch.
Every account CLI (gh, supabase, eas, vercel, flyctl, wrangler, netlify) runs as `node scripts/cli.mjs <cli> …` with the project's own token, read from the OS credential store for that one call. The global login is never used or changed, and Claude never sees a token: the person stores it, and the wrapper puts it only in the CLI's environment.

## A. Who gets it

- Stage 4: every project. Umbrella: every repo that uses an account CLI, each with its own wrapper and table; the umbrella root gets the settings only (G).
- Overlay T3: a repo that uses an account CLI: a manifest or lockfile naming one, a workflow step, a script or docs calling one, and gh whenever the repo is on GitHub.
- A project made by groundwork 1.1.0 or earlier: only when the user asks, by the T3 rules. `migrate` never places it.
- A repo that starts using one later gets its row then (C), and the pieces if it has none.

## B. Pieces and placing

- `node "<skill-dir>/tools/place.mjs" cli cli-table` (umbrella: `--to <repo>`) places `scripts/cli.mjs` (the wrapper, fixed code, never edited), `scripts/lib/cli-token.mjs` (the shared read), `scripts/lib/proc.mjs` and `scripts/cli.json` (the table).
- `scripts/cli.json` is placed once and then belongs to the project: never place `cli-table` with `--replace`. The settings deny Claude edits of the wrapper's and the guard's files (G), so the person places a newer copy, also over groundwork's own older `scripts/lib/proc.mjs` that placing `cli` keeps (`kept … (differs)`): give them the exact line, the skill path written out, such as `! node "<skill-dir>/tools/place.mjs" cli cli-guard --replace` (only the bundles whose files that git holds; umbrella: a line per repo with `--to <repo>`, and `cli-guard` alone at the root), to type at Claude's prompt (or, without the `!`, in a terminal in the folder Claude started in), then commit what it prints as `replaced`. Hand over the same way any other place line those denies stop.
- Stage 4 commits the pieces and the rewritten package scripts with `chore: bootstrap project skeleton`; overlay T3 with its own commit.
- Docs that predate the wrapper (groundwork 1.1.0 or earlier) get, in the commit that places it, their account CLI commands in the wrapper form (rotation, store release and security levels runbooks, the `ci.yml` comments), the rotation runbook's `## CLI tokens` section and the `CLAUDE.md` Secret values line's clause.

## C. The table and item names

- `{ "version": 1, "clis": { "<cli>": row } }`; a row holds `item` (the store item), `account` (the store's account field), `env` (the token variable), `clear` (rival variables to remove), `free`, `refuse` and `person` (entries `{ "words": [...], "flags": [...] }`: flags match anywhere, `--x=v` as `--x`, a word ending `*` is a prefix) and `bare` (what a call with no known subcommand counts as).
- The placed table has a row per catalog CLI, `"item": null`. Set `item` on the rows the project uses and delete the others: gh always (`ci.yml` and the docs call it); supabase with a Supabase DB; eas with a native app; the deploy target's CLI. All from stage 2's facts, never a new question.
- Items: gh `gh-<owner>`, owner = the GitHub owner of `origin`, else the project folder's name; every other CLI `<cli>-<folder>`, e.g. `gh-acme`, `supabase-acme-web`. The folder name is lowercased and any character outside letters, digits, `.`, `_` and `-` becomes `-`.
- `account` stays the CLI's name: a fixed string, never a login or a user name; reads ignore it.
- Sharing: the person may name the same item in several projects, or an item they already have (same characters, up to 100), never a CLI's own login item (a value starting `go-keyring-` is refused).
- The table only adds: `refuse` and `person` entries join lists the wrapper holds in code, which no edit removes.
- A CLI outside the seven gets a row only when its docs (context7) name a token variable that beats its stored login: `env` set to it, `refuse` entries for its login, logout and token commands, and a Bash and PowerShell deny pair for its direct and runner forms in `{{claude_deny}}`. Otherwise (profile-based CLIs such as AWS or gcloud) the report names it as not covered.
- Every load checks the whole table; a bad one stops with `scripts/cli.json: <key path>: <problem>` and runs nothing.

## D. What the wrapper does

- Run inside the repo: another working folder stops it (in an umbrella, change into the repo folder first). Classes, in order:
  - refused for everyone (exit 3): the hard floor and `refuse`. The floor: logins, logouts, account switches and setup (gh `auth` but `auth status`, flyctl `auth` but `auth whoami`); token prints and mints (`gh auth token`, `flyctl tokens create`); execution with the token (`gh alias`, `gh extension`, `eas env:exec`); token flags; global config writes (`gh config set`).
  - person-only (exit 5 for Claude): the person floor (commands that show or write project secrets such as `vercel env pull`, linking such as `supabase link`, shells into deployed machines), the deploys, releases, secret writes, prod DB applies and destroy or delete verbs the shipped table names (`gh secret set`, `gh release create`, `supabase db push`, `vercel --prod`), `bare` person (a bare `vercel` deploys) and `--store` (E; stdin a terminal too).
  - free: help, version and local commands (`node scripts/cli.mjs supabase db push --help`, `… migration new <name>`, `… status --help`), and, ahead of person-only, a call with no `--` whose only flag is a final `--help` (vercel: after a known subcommand); they get a fixed placeholder token, so a misjudged call fails its auth instead of using the global login.
  - token: everything else, `gh api` and `gh pr create` included.
- Person gate: a person-only command runs only when `CLAUDE_CODE_CHILD_SESSION` is unset and stderr is a terminal; pipes on stdin and stdout keep working. In Git Bash a stderr redirect, or a Git for Windows older than 2.47 (which gives Node no console), gets a hint to drop the redirect or run it in Windows Terminal or PowerShell. Claude gets, verbatim: "person-only: hand this exact command to the person to run in their own terminal; do not retry it through tmux, screen, script, a new terminal window, ! or an edit of scripts/cli.json". Do exactly that.
- Token runs: the stored value beats an exported variable; the CLI's rival token variables and unproven debug switches are removed; target selectors (`GH_REPO`, `FLY_APP`, …) pass through. The value goes only into the child's environment: never argv, a file, the wrapper's output or its own environment. No CI mode: workflows keep their secrets and call the CLIs directly.
- gh and flyctl run from the system PATH, never `node_modules/.bin`, which the others prefer.
- Exit: the CLI's own code; 2 setup (table, unknown CLI, item not set, folder, CLI not found); 3 refused; 5 person-only; 6 item missing; 7 store unreadable, unwritable or a bad value; 130 Ctrl-C at the store prompt. On 6 or 7 relay the printed lines to the person; never store, switch items or fall back to a login.
- `node scripts/cli.mjs` alone lists every row (`cli: <cli> item <item>: stored`, `missing` with its store command, `cannot read (<detail>)`, or `item not set`), prints no value and exits 0.

## E. Storing a token

- The person makes a token for the project's account (scoped if possible) and stores it in a separate terminal window, not Claude's `!` prompt, never pasting it into chat. Each command asks with no echo:
  - macOS and Windows: `node scripts/cli.mjs --store <cli>` (asks once, then reads the value back; each OS's own prompt cuts long tokens: 128 characters on macOS, about 256 on Windows; on Windows the item is kept on this PC only, even over an item made with cmdkey);
  - Linux and WSL: `secret-tool store --label=<item> service <item>` (needs libsecret-tools and an unlocked keyring in a D-Bus session).
- Rotation is the same command again with the same account (on macOS another account makes a second item).
- Claude never runs these, never reads the store and never asks for a value.

## F. Scripts that spawn an account CLI

- `scripts/db-push.mjs` (`reference/baseline-scaffold.md` 'DB migrations') reads the token through `scripts/lib/cli-token.mjs` when the wrapper is placed (past any package runner) and stops with the store command when the item is missing; without the wrapper (a migrated project) it runs as before.
- With Supabase, the raise script (`reference/version-gate.md` G) writes through the supabase CLI: the target `--remote=<ref>` from an environment variable as db-push does, never a linked project; the token from `../lib/cli-token.mjs` (`tokenRow`, `readToken`, `storeHint`, `childEnv`), one child environment, the value never printed. Other stacks keep the DB connection in the person's environment as a project secret outside the wrapper.
- Any other script that spawns an account CLI does the same and never writes the value into `process.env`.
- `scripts/check.json` steps such as `["supabase", "start"]` stay direct: local, no token, run under Node.

## G. Claude settings

- `templates/claude-settings.json` denies in every project, each Bash rule beside its PowerShell twin: every catalog CLI's direct and package-runner forms (`Bash(gh:*)` · `PowerShell(gh *)`, `Bash(npx <cli>:*)` …), direct store reads, `Read` of the CLIs' plain-file logins, and `Edit` of `/scripts/cli.mjs`, `/scripts/lib/cli-token.mjs` and `/scripts/lib/proc.mjs` with their `/*/` forms for an umbrella root. `gh secret set`, `gh release create` and `supabase db reset` stay. `{{claude_deny}}` keeps only project scripts that reach prod and the rows outside the catalog (C).
- Claude Code's own flows that call gh (a pull request, its checks, review comments) are denied in every project: run the same command as `node scripts/cli.mjs gh …`.
- Overlay T1's settings union adds these denies; an existing allow for a raw CLI stays and the deny wins. They bind only Claude: a person can always run a raw CLI in their own terminal.
- The settings' `hooks` block runs `scripts/cli-guard.mjs` before each Bash and PowerShell call. It applies the project's Bash deny rules to the commands the call would run in another spelling (inside a shell's `-c`, `cmd /c`, `pwsh -Command`, `Start-Process`, `eval` or `Invoke-Expression`, past `env`, `sudo`, `xargs` and like prefixes, and a program named by a path) and refuses a call that touches `CLAUDE_CODE_CHILD_SESSION`; Claude gets the reason. `Edit` of the script is denied like the wrapper's.

## H. Package scripts

- At stage 4 and in overlay T3, a `package.json` script that calls an account CLI or a runner form of one (a generator's `"deploy": "wrangler deploy"`) becomes `node scripts/cli.mjs <cli> …` with the same arguments, so the person gate applies, unless CI or a host's build runs it: the wrapper has no CI mode.
- Those kept and other project scripts that call one directly (shell scripts, a Makefile, Node scripts outside F) are not rewritten: the report lists them as still on the global login.

## I. Report

- Stage 4 end report: the output of `node scripts/cli.mjs`; verbatim "Store each missing item in a separate terminal window, not Claude's `!` prompt, and never paste a token into chat; until then Claude cannot run these CLIs."; an item listed as stored before the person stored anything: "already stored: confirm it holds this project's account token"; to share one account's token across projects, name the same item in each project's `scripts/cli.json`; Claude Code's gh flows run as `node scripts/cli.mjs gh …` here; any CLI not covered (C); never export a token in the shell that starts Claude.
- Overlay J: first that people keep their own CLIs and only Claude waits for the items, then the same lines and the scripts still on the global login (H).

## J. Limits

- The wrapper, the deny rules and the guard hook are an accident guard, not a boundary. Deliberate evasion gets past them and is never a way to finish a task: a script file or a Node one-liner that runs a CLI, a pseudo-terminal the person started (tmux, screen, script, a new Terminal window, a terminal-driving MCP server), an edit of `scripts/cli.json` or of the settings. The hook stops the common re-spellings of a denied call; closing the rest needs the OS sandbox, which groundwork does not set up. A guard that cannot run (no node, a missing or crashing script) lets the call through; the deny rules still stop the plain spellings.
- Runner forms and package scripts outside the denied patterns reach the global login (`pnpm --filter <name> wrangler`, `yarn workspace <name> wrangler`).
- Not covered: git's own credentials (`git push` over HTTPS), MCP servers' tokens, profile-based cloud CLIs (C), GitHub Enterprise Server hosts (gh through the wrapper gets a placeholder token for any host other than github.com or a ghe.com subdomain).
- Dev servers and log streams that use the account (`vercel dev`, `wrangler tail`) are person-only: they hold the token, visible to `ps eww`, while they run; local ones (`supabase functions serve`) get the placeholder. A build that runs project code (`vercel build`, `netlify build`) is a token run and holds the token the same way while it runs.
- `gh api`, `netlify api` and a gh extension or alias the person installed are token runs and reach anything the token allows.
- A token exported in the shell that started Claude is visible to Claude whatever the wrapper does.
- On Windows a PowerShell `CredRead` cannot be denied by a prefix.
- Supabase CLI 2.x and 3.x default to different targets: no DB command is free unless local by name or `--help`, so some local commands ask for the token.
