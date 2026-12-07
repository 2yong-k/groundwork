# Baseline scaffold — stage 4 filling · wiring

Details of filling and wiring the items of the `reference/baseline.md` section A table in stage 4.

### Wiring the gate scripts

Not baseline items themselves, but in stage 4 they become steps of `scripts/check.json`, which the gate `node scripts/check.mjs` runs (B3 · B4). Except for `a11y.spec.ts`, all use only Node 22 and rg (with PCRE2), with no external packages. Every project starts with `node "<skill-dir>/tools/place.mjs" check check-docs gitleaks-config secrets-workflow` (an umbrella repo: the `check-docs` row below); add the bundles of the rows below that apply with `node "<skill-dir>/tools/place.mjs" <bundle>…` (it copies each script with the `scripts/lib/` files it imports and prints `placed` · `same` · `kept (differs)` per file). Stage 3 (token lock) comes before the copy, so it runs them straight from this skill's `templates/gates/`.

| Bundle | What it does |
|---|---|
| `check` | Every project: `node scripts/check.mjs [<list>]` runs the steps of one list of `scripts/check.json` (`check` by default; `verify`, `e2e`, `install`), stops at the first failure with `check: <name> failed (exit <n>)`, and wires the hook path on its first run; `--list` prints each step's argv and resolved program and runs nothing. The starter `check.json` holds only the `docs` step: put the stack steps in front of it (table below). |
| `ui-tokens` | UI: `node scripts/build-tokens.mjs design/tokens.json --css design/tokens.css [--ts design/theme.ts]` — generates CSS variables (web) · a theme object (native, colors in hex) from the token source. In `{{cmd_check}}` the same command with `--check` goes before the contrast check — it fails when the generated files differ from the source (hand edits · a missed regeneration). The contrast check reads only the source. Exclude the generated files from the formatter · linter (Biome: `!design/tokens.css` · `!design/theme.ts` in `files.includes`) — if the formatter rewrites them, `--check` always fails. The contrast check: `node scripts/check-contrast.mjs design/tokens.json design/contrast-pairs.json` — text · background pairs × two themes; fails below the threshold |
| `check-banned` | UI: `node scripts/check-banned.mjs scripts/banned-patterns.txt <source folder>` — rg check for banned patterns (`banned-ok: <reason>` allows one line) |
| `check-docs` | Every project: `node scripts/check-docs.mjs [<docs dir>]` — spec · plan heads and whether their status matches the checkboxes · the spec of the same name · handoff section 1, the hashes of `done` · ledger `done`, duplicate ledger · ADR numbers, handoff · status board · `CLAUDE.md` · ledger sizes, no `docs/superpowers/`. Vanished hashes and more than 10 closed plans left in `docs/plans/` only warn. A single repo keeps it as the `docs` step of the `check` list. An umbrella repo has no `docs/`: place it with `node "<skill-dir>/tools/place.mjs" check gitleaks-config secrets-workflow --to <repo>` and delete the starter's `docs` step from its `scripts/check.json` (the umbrella's 'Umbrella docs hook' runs the docs gate). |
| `secret` | Every project, beside the rotation runbook (umbrella: the root): `node scripts/secret.mjs sweep <folder>...` · `node scripts/secret.mjs fingerprint` — the value comes from a hidden prompt, never an argument. Not a gate step |
| `rg-none` | Only for the boundary import check (below) and the rg checks of modules (P2): `node scripts/rg-none.mjs <rg args>` — passes only when nothing is found, 1 if something is found, 2 if rg is missing or the folder · pattern is wrong. Each use is its own step, so no failure hides behind another (never `! rg` or an exit-code comparison) |
| `sync-tokens` | Umbrella mode (P6) only: other UI repos copy the source tokens with `node scripts/sync-tokens.mjs [--check] <source tokens> <dest repo>` (as a `check.json` step: source `../<name>-fe/design/tokens.json`, dest `.`; from the umbrella root: `node <repo>/scripts/sync-tokens.mjs <name>-fe/design/tokens.json <repo>`) and check drift with `--check`. SKIP in CI, where the source is absent |
| `a11y-spec` | Web · PWA · webview shell: `node scripts/check.mjs e2e` — axe's WCAG rules and the Tab focus ring. It needs Playwright, so it is not tied into `{{cmd_check}}` and runs in the CI `e2e` job. Install and setup: `reference/client-forms.md` section C |
| `heavy` | P8 only: `node scripts/heavy.mjs <GB> <command>` heavy-command lock + wait for free memory |
| `trunk` | P8 only: `node scripts/trunk.mjs [<command>]` — open · merge · tidy · map side branches. Seven commands (`status` · `map` · `open <name>` · `merge <name> [--partial]` · `tidy` · `help` · `ledger`, with `ledger next <PREFIX>`; called with no argument it prints a short map), copied into `scripts/` together with `lib/trunk/`. An umbrella uses the umbrella `scripts/`. Not wrapped in `heavy.mjs`. Rules: the runbook `docs/runbooks/trunk.md` |

**Lists per stack** (what stage 4 writes into `scripts/check.json`, in front of the starter's `docs` step):

| Stack | `check` (before the shared steps) | `install` | `verify` (P8) | `e2e` (web · PWA · webview shell) |
|---|---|---|---|---|
| pnpm · npm | `["biome", "ci", "."]`, `["tsc", "--noEmit"]`, `["vitest", "run"]` | `["pnpm", "install", "--frozen-lockfile"]` | `"check"`, then `"e2e"` (its first step is the build); with no `e2e` list, `"check"` and the build step (e.g. `["next", "build"]`) | the build step, `["playwright", "test", "--grep-invert", "a11y.spec.ts", "--pass-with-no-tests"]`, the a11y step `["playwright", "test", "e2e/a11y.spec.ts", "--reporter=line"]` |
| uv | `["uv", "run", "ruff", "check", "."]`, `["uv", "run", "ruff", "format", "--check", "."]`, `["uv", "run", "mypy", "--strict", "<source folder>"]` (or ty), `["uv", "run", "pytest"]` | `["uv", "sync", "--frozen"]` | `"check"`, plus the build step if any | — |
| infra · contract | `["terraform", "fmt", "-check", "-recursive"]`, `["terraform", "init", "-backend=false"]`, `["terraform", "validate"]`; or `["forge", "fmt", "--check"]`, `["forge", "build"]` | — | — | — |

Each array is the `run` of a step `{"name": "<name>", "run": [...]}`; a bare array in `scripts/check.json` is refused (exit 2). Then the shared steps, on the stacks that have them: build-tokens with `--check` added and check-contrast (`ui-tokens` above), check-banned (UI), one rg-none step per boundary or module rule (below), and last the starter's `docs` step.
- Tool names are bare (never `pnpm exec`, `npx` or `.venv/bin/x`): `node_modules/.bin` is first on the steps' PATH, and `uv run` finds the venv on every OS.
- A step's environment goes in its `env` object (`"env": {"NAME": "value"}`), never as a `NAME=value` prefix.
- A string entry (`"check"`) includes that list.
- pnpm · npm `package.json` gets the aliases `"check": "node scripts/check.mjs"`, `"verify": "node scripts/check.mjs verify"`, `"e2e": "node scripts/check.mjs e2e"` and, with a DB, `"db:push": "node scripts/db-push.mjs"` (its `prepare` line: 'Secret-value hook' step 5). Docs, `CLAUDE.md` and CI name the `node` form, never an alias.

**Boundary import check** (projects whose code is split along folder boundaries, except infra · contract). Lint · types · tests do not catch the rules of `CLAUDE.md` 'Structure and boundaries', so add them as steps of the `check` list. Per boundary, keep only what applies. Examples (adjust to the stack):
- A library allowed in one folder only (a P7 SDK, etc.) imported outside it: `{"name": "imports-stripe", "run": ["node", "scripts/rg-none.mjs", "-n", "(from |import[ (]|require[(]).@?stripe", "src", "--glob", "!**/adapters/stripe/**"]}` (Python changes only the pattern: `"^\\s*(from|import) +stripe\\b"`)
- A boundary's inner implementation imported from outside (the interface is the boundary's index): `{"name": "imports-billing", "run": ["node", "scripts/rg-none.mjs", "-n", "from .(@/|[.]+/)+billing/", "src", "--glob", "!**/billing/**"]}` (Python changes only the pattern: `"^\\s*(from|import) +myapp[.]billing[.]"`)

A wrong pattern finds nothing and just passes. So once it is wired in, add one violating import, watch the gate fail and revert it. Test folders are not checked (some tests, like rule tests, use the SDK directly).

**`.worktrees/` probe** (stage 4 step 9). Side branch worktrees sit inside the root, so check that excluding `.worktrees/` from the tool configs really works. If the config is wrong, stale copies in side branches break or slow the gate. Put files that would fail types · lint · tests in `.worktrees/probe/`, see that the gate still passes, then delete them (the same shape as the boundary import check above).

Without a UI, the token · contrast · ban bundles are not placed. The `gitleaks-config` bundle writes `.gitleaks.toml` at the root (gitleaks reads it there), `secrets-workflow` writes `.github/workflows/secrets.yml`, `a11y-spec` writes `e2e/a11y.spec.ts`. `ci.yml` and `security-watch.yml` hold `{{…}}`: read them from `templates/gates/` and write the filled copies to `.github/workflows/`. `contrast-pairs.json` → `design/` (at the stage 3 lock).

**Umbrella repos from the root.** Stage 4 runs a repo's steps from the umbrella root, never with `cd`: `git init <repo>` and `git -C <repo> symbolic-ref HEAD refs/heads/main`, `--to <repo>` on every `place.mjs` call (e.g. `node "<skill-dir>/tools/place.mjs" hook --to <repo>`), `git -C <repo> …` (e.g. `git -C <repo> add .githooks/pre-commit scripts/hooks.mjs`), `--in <repo>` on `state.mjs`'s `twins` and `leftovers` calls ('Filling the Claude settings', `reference/baseline.md` section D), and `node <repo>/scripts/<script>.mjs` (e.g. `node <repo>/scripts/hooks.mjs`, `node <repo>/scripts/check.mjs`).

### First commit (every git groundwork starts)

Stage 1, stage 4 step 1, the umbrella folder and stage 3's fe repo (from the umbrella root, as 'Umbrella repos from the root' says) make their first commit this way, each step its own call.

1. `git init`
2. `git symbolic-ref HEAD refs/heads/main` (any git 2.25 or later; the `-b` option of `git init` needs git 2.28)
3. `node "<skill-dir>/tools/place.mjs" gitattributes scratch-ignore` — `.gitattributes` is the first file of the first commit, so every file is stored with LF line endings from the start; `.superpowers/.gitignore` ignores that scratch folder.
4. If the state output's `tool: git-identity` line says `missing`, ask the user for the name and e-mail before this commit and give them its `install:` lines.
5. `git add .gitattributes` together with that stage's files, each by name (never `git add -A` or `git add .`), then commit; after `kept .superpowers/.gitignore (differs)`, only if `git status --short` shows nothing in `.superpowers/`, else ask the user. At stage 4 step 1, whose files are committed only at step 10, commit `.gitattributes` alone right away (`chore: add .gitattributes`), so nothing is left staged.

Which steps run is decided by `git rev-parse --show-toplevel` in the folder (`git -C <repo> rev-parse --show-toplevel` for an umbrella repo):
- It fails: no git yet, so steps 1-5.
- It prints this folder: the git exists (an empty clone, a `git init` the user ran). With a `.gitattributes` there, step 3 without `gitattributes`, then 4 and step 5's `kept` check; without one, steps 3-5 (step 5: `.gitattributes` only): commit it alone (`chore: add .gitattributes`) before any other commit groundwork makes there.
- It prints another folder: for an umbrella repo the umbrella folder is expected, so steps 1-5 with `<repo>`. Otherwise, and when place.mjs or hooks.mjs says this folder is not the top of the git repository, ask the user whether to give this folder its own git (steps 1-2) or to start at that repo's top; never place with `--to` from below the top.

### Secret-value hook (every project, B2)

The hook scans staged changes with `gitleaks git --pre-commit --staged --redact` and blocks the commit if gitleaks is missing. In stage 4, in order:

1. gitleaks: read the `tool: gitleaks` line of the stage-4 preflight. If it is not `ok`, its `install:` line was in the "Start the scaffold?" message; place the hook once it is installed.
2. `node "<skill-dir>/tools/place.mjs" hook` — copies `.githooks/pre-commit`, `scripts/hooks.mjs` and `scripts/lib/proc.mjs`; it sets no mode.
3. `git add .githooks/pre-commit scripts/hooks.mjs`
4. `node scripts/hooks.mjs` — sets `core.hooksPath` when it is unset, the execute bit on POSIX and 100755 in the index on every OS. Its last line is the evidence: `hooks: ok (core.hooksPath=.githooks, .githooks/pre-commit 100755 in the index)`. A `FAIL hooks …` line names what to run.
5. New clones: the gate wires the hook path on its first run (`node scripts/check.mjs`), and pnpm also gets `"prepare": "git config core.hooksPath .githooks || exit 0"` in `package.json` (the same in sh and cmd.exe).
6. Show step 4's last line with the stage 4 step 9 gate output. If it is not that line, redo 2-4 (a not-the-top line: see First commit).

`.gitleaks.toml` · the hook · `scripts/hooks.mjs` · `ci.yml` · `secrets.yml` go into the one commit `ci: add required checks and secret scanning`.

### Config module (every project, B2)

env is read in this one module only. The builder writes it for the stack and commits it with `chore: bootstrap project skeleton`. On top of schema validation:

- **Test guard:** when started for tests · e2e, it starts only if the DB · RPC · external API addresses are local (`localhost` · a test container · a temp folder or in-memory DB), and refuses to start otherwise. Scheduled jobs · workers are not registered in tests (with P2, test processes get no worker · scheduler `ROLE`, and job tests call the job function directly). A deployed worker can pick up a job a test made in a shared environment and really send it. Test mode is turned on by the runner config (pytest · vitest config, Playwright `webServer.env`), not by an env file — the dev server reads env files too. 1 test: given a non-local DB address in test mode (for a file DB, a path outside the temp folder), startup is refused. Compare a file DB path with the temp folder only after normalizing both: realpath, case-fold on Windows, `/` separators, then `path.relative` (the `isUnder` and `samePath` of `scripts/lib/proc.mjs` are the pattern).
- **Server-only values (web with a server):** split a server-only schema from a public schema, and mark the module that reads the server schema `server-only` so importing it from the client fails the build. Values sent to the browser are public, down to props passed by server components · values injected at run time. Calls that need a key go through a server route and return only the result.
- **Run-time values (web with a build):** public-schema values injected at deploy time are not read in pages frozen at build time (static generation · prerender) but through routes rendered per request or a runtime config endpoint. The endpoint serves only public-schema values — server-only values stay on the server per the line above. 1 test (e2e): build with that value empty, start with the value given, and the page shows it.

### Umbrella docs hook (umbrella mode)

The umbrella's docs-only git has no CI, so the secret-value scan and the docs gate run in the commit hook (the secret rotation · incident runbooks live in the umbrella). In umbrella scaffold step 1, before the first commit, in order:

1. `node "<skill-dir>/tools/place.mjs" hook-umbrella` — `.githooks/pre-commit` plus the umbrella `scripts/` it calls (`hooks.mjs`, `check-docs.mjs`, `lib/proc.mjs`, `lib/text.mjs`). The hook blocks commits when gitleaks or node is missing, so read the preflight's `tool: gitleaks` line first. Also make the umbrella root `.claude/settings.json` from `templates/claude-settings.json` and place cli-guard there — Claude Code reads only the settings of the folder the session was opened in, so a session opened at the root (`/groundwork:new` · the P8 controller) does not get the repos' deny lists. Its `{{claude_deny}}` is the repos' values combined ('Filling the Claude settings').
2. `git add .githooks/pre-commit scripts/hooks.mjs`, then `node scripts/hooks.mjs`; its last line is the evidence, as in 'Secret-value hook' step 4.
3. If `git remote` lists a remote, also `node "<skill-dir>/tools/place.mjs" secrets-workflow`: CI scans what a clone with an unwired hook commits.
4. Commit it all together in `chore: bootstrap umbrella docs`.
5. Show step 2's last line. If it differs, redo 1-2.

### Filling the secret rotation runbook (`templates/docs/runbook-secret-rotation.md`)

Place `scripts/secret.mjs` with the runbook: `node "<skill-dir>/tools/place.mjs" secret` (umbrella: at the umbrella root, where the runbook lives).

| Placeholder | Value |
|---|---|
| `{{environments}}` | The answer to `reference/baseline.md` section C item 1 |
| `{{rotation_interval}}` | Recommended: 90 days (the provider's expiry cycle if that is shorter) |
| `{{secret_store}}` | The secret store picked with the stage 2 runtime · deploy target (e.g. the deploy platform's secret settings) |
| `{{reload_method}}` | From the deploy target: how the app picks up the new value (e.g. redeploy, service restart) |
| `{{verification_command_or_page}}` | From stage 4: a command or screen that really calls one feature using that key (not the health check, which uses no key) |

### Filling the Claude settings (`templates/claude-settings.json`)

This is the `.claude/settings.json` of stage 4 step 4. `permissions.deny` is the list Claude Code blocks when an agent calls something a person should do (prod deploys · writing secrets · applying to the prod DB · releases) — written hard rules get forgotten in a hurry. The template's fixed rules (every account CLI and its runner forms, which Claude runs as `node scripts/cli.mjs <cli> …`; `gh secret set` · `gh release create` and those named below) stay as they are in every project; only project scripts that reach prod go in the slot below. Every `Bash(…)` rule has a `PowerShell(…)` twin beside it: the PowerShell tool ignores Bash rules, so on Windows without Git Bash only the twins bind. Umbrella mode puts it at the umbrella root too ('Umbrella docs hook' step 1): its `{{claude_deny}}` is the repos' rules combined. The template's `hooks` block runs `scripts/cli-guard.mjs` before each Bash and PowerShell call; keep it as it is and place the script in the same step (`node "<skill-dir>/tools/place.mjs" cli-guard`).

| Placeholder | Value |
|---|---|
| `{{claude_deny}}` | Deny rules for project scripts that reach prod; the template's fixed rules already deny every account CLI. Replace this element, quotes included, with pairs: each `"Bash(<command prefix>:*)"` followed by its twin `"PowerShell(<command prefix> *)"` (an exact `"Bash(x)"` pairs with `"PowerShell(x)"`), or delete it when nothing applies. What goes in: with no staging, where `node scripts/db-push.mjs` reaches prod, `Bash(node scripts/db-push.mjs:*)` · `PowerShell(node scripts/db-push.mjs *)` · `Bash(pnpm db:push:*)` · `PowerShell(pnpm db:push *)`; a project deploy script that does not go through the wrapper, the same way; for a CLI outside the catalog, the direct and runner-form pairs of the contract the 'Account CLI wrapper' section points to |

- Not put in: what the project settings already carry from the template — `deny` for every account CLI with its runner forms and store reads · `terraform apply` · `terraform destroy` · `.env.production*` reads (with their twins and the `Get-Content` rule), and `ask` for `git push` — and prefixes that would block commands stage 4 · the gates call (`node scripts/check.mjs` and its lists · the staging `node scripts/db-push.mjs` · the wrapper's free stage-4 calls `node scripts/cli.mjs supabase db push --help`, which a DB migration calls to settle its target, `node scripts/cli.mjs supabase migration new <name>` and `node scripts/cli.mjs supabase status --help`).
- Check, in stage 4 step 9: run `node "<skill-dir>/tools/state.mjs" twins`; it must print `twins: 0 missing` (exit 0), else add the twin each `twin-missing:` line names. Then call one denied rule with `--help` added (e.g. `gh secret set --help`) in the shell tool you are using, and in each of them when both a Bash and a PowerShell tool exist; each call must be denied (if it is not, only the help prints). Name a tool that was not denied in the report: settings written in this session are read from the next session on, so check again then. Umbrella mode checks the root settings from a root session, and each repo's settings from the root with `node "<skill-dir>/tools/state.mjs" twins --in <repo>` (each must print `twins: 0 missing`; name the repo in the report when not).

### Filling the incident runbook and hardening table (`templates/docs/runbook-incident.md` · `templates/docs/security-levels.md`)

Moved to `reference/baseline-security.md`, same heading.

### Filling the release runbook (`templates/docs/runbook-release.md`)

Types with an empty B7 cell (a CLI · library that does not deploy) do not get it. No new questions.

| Placeholder | Value |
|---|---|
| `{{tag_deploy}}` · `{{deploy_order}}` | The same cells of ADR `release-model` as they are |
| `{{rollback_method}}` | The command or screen, found in stage 4 from the deploy target's docs, that rolls back to the previous release (the same image digest · revision) (re-running the previous release's deploy also counts). For a deploy that cannot be rolled back (contracts, etc.), `cannot roll back — ` followed by what to do instead. If unknown, `tbd — set before checkpoint 1` |

The query commands of the daily check (section 8) are found in stage 4 from the deploy platform's docs and written into the table. If unknown, leave `tbd — set before checkpoint 1` (the `tbd` check of ③ "before checkpoint 1" catches it).

### Filling `ci.yml`

| Placeholder | pnpm (Node) | uv (Python) |
|---|---|---|
| `{{cmd_install}}` | the YAML below, as it is | the YAML below, as it is |
| `{{cmd_check}}` | `node scripts/check.mjs` (every stack; the same command as in CLAUDE.md) | `node scripts/check.mjs` |
| `{{cmd_audit}}` | `pnpm audit --audit-level high` | `uv run pip-audit` (dev dependency) |
| `{{cmd_deadcode}}` | `pnpm knip` (dev dependency) | `uv run vulture <source folder>` (dev dependency) |

```yaml
# pnpm (the package.json packageManager version, 10.26 or later; never the runner's corepack)
      - run: npm i -g pnpm@<exact version> && pnpm install --frozen-lockfile
# uv (the uv --version of stage 4, 0.9.25 or later)
      - run: pipx install uv==<exact version> && uv sync --frozen
```

Replace each `- run: {{cmd_install}}` line with the one for the stack (a CI line runs on Linux only, so it may chain).

- If a value contains `: ` or `#`, quote it (bare, it breaks the YAML).
- The gate's type-check step also covers `scripts/` · `tests/`, which the build does not see, and its lint is the read-only variant (no `--write` · `--fix` editing files). CI runs without `.env*`, so local e2e runs with the same fail-fast env too (backend · external addresses pointed somewhere unreachable) — local green is not CI green.
- The runner image is a pinned version (`ubuntu-24.04`), not `ubuntu-latest`. When `-latest` moves, tool installs get refused and CI turns red overnight. To upgrade, change the `runs-on` of all three workflows in one commit and watch the first run. When the image retires it fails loudly (better than a silent move).
- If the gate uses `rg` (`check-banned`, `rg-none` for boundaries · modules), GitHub's Ubuntu runner has no ripgrep, so uncomment the ripgrep install step of the `check` job (only the `check` job uses rg). Do not prepend the install command to `{{cmd_check}}` — it is the exact command of the local gate.
- Check locally too: the `tool: rg` line of the stage-4 preflight (`node "<skill-dir>/tools/state.mjs" preflight`) must read `ok <version> pcre2`; otherwise give the user its `install:` line. Until rg with PCRE2 is installed, gates with rg steps fail.
- For infra · contract, B4 is format · validate jobs only: `{{cmd_install}}` installs that tool (the official install method, version pinned) and the `check` list holds its format check and validate steps (table above). Without the tools, delete the `audit` · `deadcode` jobs.
- The `check` and `e2e` jobs set up Node 22 with the pinned `actions/setup-node` (the gate scripts need it). A project that pins its Node version (`engines` · `.nvmrc`) replaces `node-version: 22` with `node-version-file`.
- For a native app · webview shell, uncomment the `eas-build` job and replace its `- run: npm ci` line with the stack's install line from the block above (uncommented, same indent). The job runs only on manual dispatch (`workflow_dispatch`) — it builds both platforms at once, so running it on every push uses up the monthly EAS build quota in days. `eas-cli` is an exact-version devDependency — CI does not fetch it separately, and it goes through the lockfile · the 3-day hold. If the available versions trip the `audit` job's audit or the 3-day hold, leave `eas-cli` out and keep the job commented, with the reason and 'uncomment when a passing version is out' in the comment above the job. No audit · 3-day-hold exceptions even for dev tools. The user puts the `EXPO_TOKEN` secret in the repository settings.
- For web · PWA · webview shell, uncomment the `e2e` job and replace its `- run: npm ci` line with the stack's install line from the block above (uncommented, same indent). It runs `node scripts/check.mjs e2e`; the browser follows the lockfile's Playwright version. On a stack without `pnpm`, replace the Playwright install line with that stack's.
- The template is Linux-only on purpose: the gate is the same `node scripts/check.mjs` on every OS and groundwork's own CI runs it on Windows, so add no Windows job.

### Supply-chain settings (B10)

Moved to `reference/baseline-security.md`, same heading.

### Account CLI wrapper

Stage 4 step 6, first, every project: `node "<skill-dir>/tools/place.mjs" cli cli-table`, then fill `scripts/cli.json`, switch package scripts and report as `reference/cli-wrapper.md` says. Every account CLI call after it runs as `node scripts/cli.mjs <cli> …`.

### Client version gate

Stage 4 step 6, every project with a client that talks to a server (`reference/baseline.md` section B): read `reference/version-gate.md` and build what it says; it is baseline, not a choice. Its `db` check list (local Supabase) is not `verify-db` (staging constraints).

### DB migrations (B7, projects with a DB)

The schema changes only through SQL migration files. Put the three things below in the scaffold and commit them with `chore: bootstrap project skeleton`.

- **Folder:** one standard location of the tool (Supabase: `supabase/migrations/`, new files with `node scripts/cli.mjs supabase migration new <name>`). Applied files are never edited; add a new file.
- **One apply command:** `node scripts/db-push.mjs` (every stack; pnpm also gets `"db:push": "node scripts/db-push.mjs"`) applies the migrations, then generates types (e.g. `supabase gen types`).
  - No generation if the apply fails. Generation writes to `<types file>.tmp` and renames it over the types file only on success, so a failed generation never empties it.
  - A DB tool that prints no types on stdout (it writes its own types files, e.g. `prisma generate`, or has no types step): in the block below, replace the lines from `const [tool, ...args]` to `return 0` with `return run({{db_types_argv}}, { cwd: root, env })` (no types step: `return 0`), and make the comment and the `node:fs` import match (only `existsSync` stays).
  - Generated files are committed and never edited by hand.
  - It needs a live DB, so it stays out of the gate's default list.
  - The targets are dev · staging. Prod follows the deploy order of ADR `release-model`.
  - It runs only on `main` in the main checkout: the script checks `git rev-parse --abbrev-ref HEAD` first. Applying to the shared DB from a side branch puts the migration history out of step with main.
- **One verify command:** `node scripts/check.mjs verify-db` (a `verify-db` list in `scripts/check.json` whose step runs the stack's DB check, e.g. `["vitest", "run", "db-checks"]` or `["uv", "run", "pytest", "tests/db"]`) checks against the real DB (staging) that constraints · triggers · unique indexes really reject bad input. It inserts violating rows inside a transaction, confirms the rejection by SQLSTATE (unique violation `23505`, foreign key `23503`, check constraint `23514`) and rolls back. Make it in the scaffold even with no constraints yet: with an empty check list it reports `0 checks` and exits, and the migration task that creates a constraint adds its check. It needs a live DB, so it stays out of the gate's default list; run it after migrations that change constraints. Never run it against prod.

**`scripts/db-push.mjs`**: write the block below as the whole file and fill its four slots with JavaScript source: `{{db_push_env}}` a quoted string literal naming the env var that holds the target ref (`'SUPABASE_STAGING_REF'`); `{{db_push_argv}}` and `{{db_types_argv}}` array literals of quoted strings that may use the constant `ref` (`'--remote=' + ref`); `{{db_types_file}}` the types file as a quoted root-relative path with `/`.

<!-- pattern: db-push -->
```js
// node scripts/db-push.mjs: applies the DB migrations, then writes the generated types. It runs only on main,
// takes the target ref from an environment variable and replaces the types file only when generation succeeds.
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SetupError, capture, run, withPathFirst } from './lib/proc.mjs';

const REF_VAR = {{db_push_env}};
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function main() {
  const head = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, trusted: true });
  if (head.status !== 0 || head.stdout.toString().trim() !== 'main') {
    process.stderr.write('db-push: runs only in the main checkout (with P8: docs/runbooks/trunk.md 3)\n');
    return 1;
  }
  const ref = process.env[REF_VAR];
  if (!ref) {
    process.stderr.write(`db-push: pass the target ref as ${REF_VAR}\n`);
    return 1;
  }
  const push = {{db_push_argv}};
  const bin = path.join(root, 'node_modules', '.bin');
  let env = existsSync(bin) ? withPathFirst(process.env, bin) : process.env;
  // With the account CLI wrapper placed, a CLI named in push gets its token from the OS store.
  const shared = path.join(root, 'scripts', 'lib', 'cli-token.mjs');
  const lib = existsSync(shared) ? await import('./lib/cli-token.mjs') : null;
  const { cli, row } = lib?.tokenRow(root, push) ?? {};
  if (row) {
    const read = lib.readToken(row);
    if (!read.ok) {
      for (const line of lib.storeHint(cli, row, read)) process.stderr.write(`db-push: ${line}\n`);
      return 1;
    }
    env = lib.childEnv(cli, row, env, read.value);
  }
  const applied = await run(push, { cwd: root, env });
  if (applied !== 0) return applied;
  const [tool, ...args] = {{db_types_argv}};
  const file = path.join(root, {{db_types_file}});
  const tmp = `${file}.tmp`;
  const types = capture(tool, args, { cwd: root, env });
  process.stderr.write(types.stderr);
  if (types.status !== 0) {
    rmSync(tmp, { force: true });
    return types.status;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(tmp, types.stdout);
  renameSync(tmp, file);
  return 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  process.stderr.write(err instanceof SetupError ? `db-push: ${err.message}\n` : `${err?.stack ?? err}\n`);
  process.exitCode = 2;
}
```

**Filling it** (Supabase v3.0, staging): `{{db_push_env}}` = `'SUPABASE_STAGING_REF'`, `{{db_push_argv}}` = `['supabase', 'db', 'push', '--yes', '--remote=' + ref]`, `{{db_types_argv}}` = `['supabase', 'gen', 'types', '--remote=' + ref]`, `{{db_types_file}}` = the types file (e.g. `'src/db/types.ts'`). Prod only (no staging): `'SUPABASE_PROD_REF'` and no `--yes`. The ref is never written in the repo: with the variable unset the script stops without changing anything; write in the report 'pass the staging ref as `SUPABASE_STAGING_REF`'. Then `node "<skill-dir>/tools/state.mjs" leftovers` (umbrella: `--in <repo>`) must print no `leftover` line for `scripts/db-push.mjs`.

- Never omit the target: settle it with `node scripts/cli.mjs supabase db push --help` and write it out (`db push` through the wrapper is person-only, and the Claude settings deny the raw CLI). The default target differs by version: v2.109 defaults to the linked project with `--linked` · `--local`; v3.0 defaults to local with `--remote`.
- v3.0 stops commands that change a hosted project (`db push`, etc.) with `HostedMutationConsentRequiredError` instead of asking when there is no terminal or an AI agent runs them (nothing changes; piping a "y" into it does not get through either). `scripts/db-push.mjs` does not rely on the linked project; it pins the target with `--yes --remote=<staging ref>` on `db push` and `--remote=<staging ref>` on `gen types`. Commands that reach prod get no `--yes`.
- Do not query the account to find the ref. Commands that need the account token, such as `supabase projects list`, stop until the person stores the item; `link` and `login` never run for Claude.
- The CLI is an exact-version devDependency (B10). If the version fetches its binary through an install script, add it to the allowlist. v3.0 ships the binary as an optional dependency, so it is not added.

### Alerts and audit log (B11)

- **One mail address receives everything:** `{{alert_email}}` (the answer to `reference/baseline.md` section C item 3). Every security alert · 5xx · job failure · daily watch failure comes here.
- **Send only what needs a person to act.** Informational records stay in logs. The subject starts with `[severity][project][signal]` so the morning order can be set from subjects alone, and the first body line gives the runbook section path from the table below (e.g. `docs/runbooks/incident.md A`).

| # | Signal | Source | Mail | Runbook section |
|---|---|---|---|---|
| 1 | Daily dependency watch failure (only projects with the watch) | GitHub (`security-watch.yml`) | On every failure | B |
| 2 | Admin · permission actions: granting · revoking roles, creating keys · tokens, admin actions that move money, security setting changes | App audit log | Per event (if they pile up, a digest mail via the hardening table) | A |
| 3 | Auth anomalies: a spike in failed logins, an admin account logging in from a new device · location | The app or the auth provider's feature | When over the threshold | A |
| 4 | Cloud · platform audit: permission · role changes, new access keys, deploys from outside CI, direct server · container access, root · owner logins | The deploy platform's audit-log alert feature | Per event | A |
| 5 | 5xx · job failures | B6 | When over the threshold | 0 |
| 6 | Money-flow anomalies: nearing · exceeding limits, a sudden balance drop, attempts to send to unregistered addresses, (with user-money actions) a spike of withdrawals · sells by many users in a short time | P9 | Per event | C |
| 7 | External-script anomalies: never-seen hosts among CSP violation reports (user-money web front ends only) | The app's CSP report endpoint | Per new host (batched) | E |
| 8 | Monthly budget: cloud · CI spend nearing the set budget (projects using cloud or paid CI) | The platform's budget alert | When over the threshold | None — find the cause on the spend screen (big services · scaling limits · CI minutes) and decide whether to cut or raise |

- **Route:** signals from the app (2 · 3 · 5 · 6 · 7) go straight out through one mail-sending service. Pick it in stage 4; recommended is SES if you already use AWS, otherwise Resend (at alert volume Resend stays within its free plan and SES costs next to nothing — check prices on the official pages when picking). Signals 1 · 4 · 8 are mails the platforms send.
- The alert function sits behind one P7-style adapter layer (switching the sending service leaves app code unchanged).
- **Batching:** the same signal within a set window of a few minutes is batched into one mail (count and first · last time in the body). Because if alerts pile up during an attack and hit the daily send limit, the alerts that matter get blocked.
- The sending key follows the B2 secret rules and `docs/runbooks/secret-rotation.md`. The sending service account goes in the non-cloud admin account table of `docs/runbooks/security-levels.md` ③, and with P7 on, one line in `docs/vendors.md` too.
- **Signal 4:** `/groundwork:new` does not handle live cloud credentials. In stage 4 find the steps that turn on audit-log alerts in that platform's docs and write them as a task for a person into `{{cloud_audit_alert_steps}}` under ③ "Now" of `security-levels.md`. With an infra repo (IaC), put the alert settings in code. If the platform's built-in features cannot do it, write "not possible — hardening table" and add a line to ②.
- Signal 6 for a contract-only project with P9 on follows the `reference/modules/P9.md` scaffold.
- **App audit log:** one append-only store (a table or a stream), one line per admin action (who · what · target · before/after · request id · time). The app's normal permissions cannot delete or edit it.
- **Scaffold (server · API):** one alert-sending function (enforces the subject format, recipient from the config module's `ALERT_EMAIL`) · one audit-log write function · two tests — ① calling one admin action produces one audit-log line and one alert (mail sending is a fake) ② calling the same signal several times within the window sends once with the right count. Commit `feat: add audit log and alert sender`.
- **Live check (a person):** at the end of stage 4, really send 1 test mail through the alert function and confirm it arrived on the phone.

### Generator boilerplate

Stage 4 step 5: if a generator (`create-next-app`, …) was used, **delete its boilerplate**: default landing, logos, gradients, the `system-ui` stack, example components. Wire the generated `design/tokens.css` (native: `design/theme.ts`) into the global styles and leave only an empty layout that follows the `DESIGN.md` conventions. `AGENTS.md` is not boilerplate: never edit or delete it or its managed block (`next dev` updates it). When the repo has one, the `CLAUDE.md` of step 8 starts with the line `@AGENTS.md`; a `CLAUDE.md` linked to `AGENTS.md` is made a real file first.

### Stage-4 commits

Stage 4 step 10: once every gate is green, commit right away, one commit per concern — `ci: add required checks and secret scanning` first, since 'Secret-value hook' step 3 already staged the hook and `scripts/hooks.mjs` (leave them staged: `node scripts/hooks.mjs` set the hook's 100755 index mode) · `chore: bootstrap project skeleton` · `feat(design): add contrast and banned-pattern checks` (UI) · `feat: add the client version gate` (a client that talks to a server) · `chore: add the heavy-command lock` (P8) · `chore: add app config and EAS profiles` (native) · the baseline security commits named in this file and in `reference/baseline-security.md`. If generator boilerplate was stripped and tokens wired, a separate commit `refactor: strip generator boilerplate and wire design tokens`.

## Output map

```
CLAUDE.md  CONTEXT.md(## Project profile)  DESIGN.md(UI)
docs/adr/NNNN-*.md   docs/specs/YYYY-MM-DD-<topic>-design.md   docs/plans/YYYY-MM-DD-<topic>.md   docs/runbooks/
docs/design/directions.html(UI)   design/tokens.json → tokens.css|theme.ts, contrast-pairs.json(UI)
scripts/(check.mjs · check.json · gates · hooks.mjs · cli-guard.mjs)   .github/workflows/*.yml   .gitleaks.toml   .gitattributes   .githooks/pre-commit   .claude/settings.json
src|app/<folder per boundary>/   tests/   .gitignore   .worktrees/(ignored)   .env.example   package.json|pyproject.toml   biome.json|ruff config
(P7) docs/vendors.md   (P8) docs/ledger.md docs/plans/handoff.md docs/plans/status.md docs/runbooks/trunk.md scripts/heavy.mjs scripts/trunk.mjs   (native) app.config.ts eas.json
```

Umbrella mode:
```
<name>/            ← docs-only git (.gitignore: <name>-*/)
  CLAUDE.md(umbrella: repo map · docs rules)  CONTEXT.md  scripts/  .githooks/  .gitattributes  docs/{specs,plans,adr,design}/  .worktrees/(ignored)  (DESIGN.md · directions.html in docs/design/)
  <name>-fe/       ← its own git: CLAUDE.md(gitignored) design/tokens.json src/ tests/ …
  <name>-be/       ← its own git: CLAUDE.md(gitignored) src/ tests/ …
```
