# groundwork

groundwork is a Claude Code plugin for starting a new project. Run `/groundwork:new` in an empty folder and Claude interviews you, writes the project's documents from your answers, builds a working skeleton, and then proposes the first task. Run it in a project that already exists and it adds the same rules and checks without deleting anything (the overlay).

It is for developers who start a project with Claude Code and want decisions, rules and checks written down from the beginning, so later sessions follow them. It starts when you type the slash command; the one exception is the search skill, which Claude may also start when search visibility comes up. Typing it again in a half-finished folder resumes from the stage where it stopped.

## Quick start

Install it in Claude Code:

```
/plugin marketplace add anthropics/claude-plugins-official
/plugin marketplace add 2yong-k/claude-plugins
/plugin install groundwork@2yong-k
```

groundwork depends on superpowers (see [Dependency](#dependency)); Claude Code installs it for you from the `claude-plugins-official` marketplace. The first line adds that marketplace: without it, groundwork installs but fails to load because superpowers is missing. Skip the line if you have already added it.

Then make an empty folder, start Claude Code in it, and type the command with a one-line purpose:

```
/groundwork:new a shopping list web app the family shares
```

What to expect:

- It asks one question per message, each with its recommended answer and the reason. The purpose you typed answers the first question.
- It interviews you about the product (users, core scenarios, what is out of scope, done criteria), then about the skeleton (stack, storage, auth, boundaries). With a UI, it adds a design interview that ends in locked design tokens.
- It writes the documents from your answers and asks for your approval at the end of each stage. It creates no project files before that approval, except `CONTEXT.md` and `docs/adr/` during the interviews.
- It builds the skeleton and runs the gate (defined below) until it is green, then commits. It never pushes.
- It proposes one to three first tasks from the plan and waits for your pick.

## What it leaves in your project

A gate is one command, `node scripts/check.mjs`, that runs the steps listed in `scripts/check.json`: lint, type checks, tests and the project's other checks. The same command runs in CI and on every OS. Paths are relative to the project root; the full list is the Output map in `plugins/groundwork/skills/new/reference/baseline-scaffold.md`.

- `CLAUDE.md`: the project's rules on one screen. State and history stay in docs and git.
- `CONTEXT.md`: the product summary, the glossary and the project profile.
- `docs/adr/`: one decision record per hard-to-reverse choice.
- `docs/specs/` and `docs/plans/`: the design spec and the implementation plan, each with a status that the docs gate checks.
- `docs/runbooks/`: incident response, secret rotation, release (for projects that deploy), and `security-levels.md`, which lists nine checkpoints and says when to run `/groundwork:security-audit`.
- `scripts/`: the gate entry `check.mjs` with its step list `check.json` and the gate scripts (for example the docs check and, with a UI, the token, contrast and banned-pattern checks); `scripts/hooks.mjs` wires the commit hook in a new clone.
- `.githooks/pre-commit`: scans staged changes for secrets with gitleaks before each commit.
- `.gitattributes`: keeps line endings LF on every OS.
- `.github/workflows/` and `.gitleaks.toml`: CI with the required check job, plus secret scanning.
- `.claude/settings.json`: deny rules for commands a person should run, such as deploys and secret writes, and for the account CLIs gh, supabase, eas, vercel, flyctl, wrangler and netlify called directly or through a package runner, including Claude Code's own flows that call gh (pull requests, their checks, review comments). The rules bind only Claude, and they guard against accidents, not against a deliberate way around them (the CHANGELOG lists those); you can still run any CLI in your own terminal. Its `hooks` block runs `scripts/cli-guard.mjs` before each shell command Claude runs: it applies the same deny rules to a command re-spelled through another shell, a path or a prefix, and refuses one that touches the variable that marks Claude's shell, in every permission mode, bypassPermissions included.
- `scripts/cli.mjs`, `scripts/cli.json` and `scripts/lib/cli-token.mjs`: the account CLI wrapper, in every new project and, in an overlay, in a repo that uses one of those CLIs (on GitHub, gh always counts); a project made by groundwork 1.1.0 or earlier gets it only when you ask. Claude runs those CLIs only as `node scripts/cli.mjs <cli> …`, with this project's own token read from the OS credential store for that one call and passed only to the CLI; the wrapper never uses or changes your global login. Claude cannot use a CLI's account until you store its token in a separate terminal window, with the command `node scripts/cli.mjs` prints for it: `node scripts/cli.mjs --store <cli>` on macOS and Windows, `secret-tool store --label=<item> service <item>` on Linux and WSL. A `package.json` script that calls one of those CLIs is switched to the wrapper unless CI or a host's build runs it, so it needs the stored token when you run it too.
- With a client that talks to a server (web, PWA, native app or webview shell): the client version gate. Each client sends an `X-Client-Version` header, the server keeps a minimum per client and answers an API call from an older build with HTTP 426 `client_outdated` (with Supabase, Auth, Storage and Realtime calls are not checked), and the client reloads or shows an update screen. Nothing is blocked until you raise the minimum with `node scripts/release/raise-min-version.mjs`, which asks you to type a confirmation (without a database it prints the value to set on the host); the "Security fix" section of `docs/runbooks/release.md` says when. It pushes out old builds and is not access control, since a client can send any header. Projects with a web client also get `e2e/version.spec.ts`.
- With a UI: `DESIGN.md`, `design/tokens.json` (the token source) and `docs/design/directions.html`.
- Only for projects that switch the matching module on: `docs/vendors.md` (external dependencies) and, for a multi-week project, `docs/ledger.md`, `docs/plans/handoff.md`, `docs/plans/status.md`, `docs/runbooks/trunk.md` and `scripts/trunk.mjs`.

What groundwork runs, sends and fetches. The plugin itself has no Claude Code hooks (a project gets the guard hook above) and sends no telemetry of its own; it runs when you type `/groundwork:new`, `/groundwork:security-audit` or `/groundwork:seo`, and Claude may also start `/groundwork:seo` on its own when search visibility comes up. On your machine it runs `node`, `git`, `rg` and `gitleaks` (and, in an overlay, `python3`, `python` or `py -3` with `--version` to find the project's Python), opens the design sheet with your OS opener, copies template files into the project, and has Claude run the project's own lint, type-check and test tools; it never pushes, deploys or writes secrets, and the install lines it prints are yours to run. When stage 4 or an overlay finishes, Claude runs the account CLI wrapper, `node scripts/cli.mjs`, which looks up each listed token in the OS credential store (`/usr/bin/security find-generic-password` on macOS, `powershell.exe` calling CredReadW on Windows, `secret-tool lookup` on Linux and WSL) and prints only whether it is stored. Later account CLI calls that need a token read it the same way and pass it only to that CLI. The search skill's crawler, `crawl.mjs`, fetches pages only from the origin you name (and that origin's robots.txt and sitemaps), one request at a time and 500 milliseconds apart unless you set another pace (with `--compare-ua`, each page again as Googlebot and as an HTML-limited crawler); it sends no cookies, runs no page scripts and never follows a link to another origin. The network is reached only through the tools it has Claude run. Claude's own web fetch (its WebFetch tool) is one of them: in the design interview it opens the reference sites you name by URL, and the search skill has it re-read the public source page listed in its `SOURCES.md` before it states a fact last checked more than six months earlier; each sends only the request for that page. The package manager (pnpm through the npm registry, `registry.npmjs.org`; uv through `pypi.org` and `files.pythonhosted.org`, plus Astral's Python downloads from `github.com`, `releases.astral.sh` and `raw.githubusercontent.com` when no matching Python is installed) sends package names and versions, and a package's install script may download more. With a UI, the direction sheet loads fonts from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`), and a web, PWA or webview-shell project downloads its Playwright browser from `cdn.playwright.dev` (fallback `playwright.download.prss.microsoft.com`; on Debian or Ubuntu `--with-deps` also uses the system apt mirror). With a database, the Supabase CLI talks to `api.supabase.com` and the hosted project's Postgres, sends usage events to PostHog (`eu.i.posthog.com`; turn it off with `supabase telemetry disable` or `DO_NOT_TRACK`) and checks `api.github.com` for updates. With money-moving keys (P9), the optional Privy check installs `@privy-io/node` from the npm registry and calls `auth.privy.io` and `api.privy.io` with your Privy test app. For a native app or webview shell, Expo EAS (`pnpm exec eas`) calls `api.expo.dev`, uploads the project for a cloud build and sends usage events to `cdp.expo.dev` (turn it off with `DISABLE_EAS_ANALYTICS`). The `gh` steps in the runbooks call `api.github.com`. The CI files it writes run on GitHub Actions: the checkout and setup-node actions (setup-node downloads Node from GitHub releases, falling back to `nodejs.org`, when the runner lacks Node 22), the package install above, `apt` for ripgrep, the gitleaks release from `github.com/gitleaks/gitleaks/releases`, a dependency audit on each push and daily against the npm registry or PyPI that sends dependency names and versions, and, with the matching switches on, Playwright and EAS builds as above (the only secret passed to a third party is `EXPO_TOKEN`, to Expo).

## Requirements

- Tested on Claude Code 2.1.336. The plugin uses plugin `userConfig`, `${CLAUDE_SKILL_DIR}` and plugin `dependencies`.
- The turn that `/groundwork:new` starts runs on Opus at xhigh effort (its `SKILL.md` sets `model: opus` and `effort: xhigh`; the `CLAUDE_CODE_EFFORT_LEVEL` variable and an effort cap take precedence). Later turns, the rest of the interview included, run on your session's model and effort, so set the session to Opus at high effort or above with `/model` and `/effort`.
- With an API key, turns on Opus are billed at Opus rates; on a subscription plan they count as Opus usage.
- Systems: macOS, Linux, WSL2 (keep projects under `~`, the Linux home, not `/mnt/c`; `~/.claude/CLAUDE.md` there is a different file from the Windows one) and Windows 10 or 11 with or without Git Bash, checked in CI and partly by hand on one Windows 11 PC (see "Not yet checked on a real Windows PC" below).
- On the PATH: git 2.25 or later and Node 22 or later. No bash. Projects it scaffolds also use gitleaks 8.19 or later for the commit hook and ripgrep (`rg`) with PCRE2 for some gates; `/groundwork:new` checks both before it scaffolds. `gh` is optional.

| Tool | macOS | Windows | Linux |
|---|---|---|---|
| Node | `brew install node` | `winget install OpenJS.NodeJS.LTS` | https://nodejs.org/en/download (distribution packages are often older than 22) |
| git | `brew install git` | `winget install Git.Git` (or MinGit) | `sudo apt install git`, `sudo dnf install git`, `apk add git` |
| gitleaks | `brew install gitleaks` | `winget install Gitleaks.Gitleaks` | the release binary from https://github.com/gitleaks/gitleaks/releases |
| ripgrep | `brew install ripgrep` | `winget install BurntSushi.ripgrep.MSVC` | `sudo apt install ripgrep`, `sudo dnf install ripgrep`, `apk add ripgrep` (Ubuntu 22.04 and older ship it without PCRE2: use a release build from https://github.com/BurntSushi/ripgrep/releases) |

- On Windows without Git Bash, git hooks still run through git's own `sh`.
- On Windows, Claude Code's PowerShell tool must be on when its Bash tool is not: without Git Bash it is on unless `CLAUDE_CODE_USE_POWERSHELL_TOOL=0` is set; with Git Bash, a bare `Bash` deny rule or `--disallowedTools Bash` turns it off too, unless `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` is set.
- Windows 11 Smart App Control, when on, blocks a program or native module that is unsigned and not yet known to Microsoft's reputation service, with no per-app exception. A project tool can hit it (on one PC, Biome and knip's parser); Claude can move to another tool and record why in an ADR.
- superpowers is outside groundwork's promise but named here: its SessionStart hook declares `shell: "bash"`, so without Git Bash Claude Code shows a Git Bash install prompt and that hook's context is not injected, while its skills stay callable by name, which is how `/groundwork:new` uses them.
- On Linux and WSL, storing an account CLI token needs `secret-tool` (on Debian and Ubuntu, the packages libsecret-tools and gnome-keyring) and an unlocked keyring in a D-Bus session (on WSL, systemd on or `dbus-run-session`); until a token is stored, Claude cannot use that CLI's account in the project.
- Alpine: Claude Code itself needs bash or zsh; groundwork does not.

Windows is checked in CI on hosted runners with and without Git Bash, and partly by hand on one Windows 11 PC with Git Bash; these are the conditions neither showed in full, and each line says what CI did cover.

### Not yet checked on a real Windows PC

- **1.** A plugin update leaves LF files in the cache. CI checks a sparse clone of the plugin under `core.autocrlf=true`, not the installer or an update. A probe on a hosted Windows runner on 2026-11-23 found no file with a CR in cone or non-cone sparse checkouts of the plugin.
- **2.** Claude in a real Windows session runs `/groundwork:new` to a green gate and first commit without Git Bash. CI runs the same commands through sh, bash, zsh, cmd.exe, PowerShell 5.1 and 7, and the whole first-commit chain without Git Bash, but not through Claude.
- **3.** A Bash tool backed by MinGit `sh.exe` through `CLAUDE_CODE_GIT_BASH_PATH`. CI runs the hooks with a pinned MinGit on the `windows-pwsh` leg; no Bash tool is involved.
- **4.** Permission twins enforced; scoped Bash denies plus twins leave PowerShell on; settings written mid-session; `.exe` and `pwsh -c` forms; `Get-Content` against `Read` denies. CI checks that every Bash deny and ask rule has its PowerShell twin; it cannot show what Claude Code enforces.
- **5.** Skill paths (`${CLAUDE_SKILL_DIR}`) and Read-tool paths in Windows form. CI runs the plugin tools from a copy in a folder whose name holds a space, an accented letter and a Hangul syllable; it cannot show what Claude Code substitutes.
- **6.** `claudeMdExcludes` with Windows paths. CI checks the `claudeMdExcludes` line of the settings template; not that Claude Code applies it to Windows paths.
- **7.** Line endings written by Write and Edit on Windows (code guards are tested on every OS). CI writes CRLF bytes in code on every leg and runs each guard on them.
- **8.** Developer-PC defaults the runner lacks: Developer Mode off, long paths off (pnpm install in a side or temp worktree), Defender during temp removal and lock dirs, only `Git\cmd` on PATH, a Korean user-profile path. CI sets `core.autocrlf true` on both Windows legs, runs the tests in a folder whose name holds a space, an accented letter and a Hangul syllable, and runs `windows-pwsh` with Git dirs off PATH and a pinned MinGit first; the hosted runner still has Developer Mode, long paths and no Defender scan of temp files that a developer PC may lack, so a green run does not show them. On 2026-11-23 the hosted runner had long paths on and let the tests make symlinks, and git refused a 280-character worktree path without `core.longpaths` whatever the Windows setting.
- **9.** Commit hooks with MinGit installed by hand and from GUI clients; the umbrella hook finding `node` on git's PATH. CI runs the commit hooks with a pinned MinGit; it does not install it by hand or commit from a GUI client.
- **10.** What Claude Code sends on Esc or a tool timeout to `node scripts/trunk.mjs merge` and to `heavy.mjs`, the cleanup, and children left running. CI kills a gate with `taskkill /T /F` mid-run on the Windows legs and checks that a rerun leaves no temp worktree, record or lock; it does not send what Claude Code sends.
- **11.** A background run of `merge` from the PowerShell tool. CI runs `merge` through a real `.cmd` under `heavy.mjs`, not as a background run of a Claude Code tool.
- **12.** The umbrella stub: on-demand loading and its relative `@import` on Windows. CI checks the stub files and their `@import` lines; not that Claude Code loads them on demand.
- **13.** Non-ASCII output (trunk glyphs, Hangul paths) through the PowerShell tool 5.1 and 7. CI checks the bytes written for paths with an accented letter and Hangul; not how the PowerShell tool shows them.
- **14.** Weft on Windows and Linux: trunk's lookup (`weft.exe` on PATH, else `~/.weft/bin/weft[.exe]`) and opening the map in it; the opener (`explorer.exe`; `wslview` or `explorer.exe` from WSL), and a path holding a comma. CI checks trunk's lookup and opening with a stand-in weft on PATH on Linux and macOS, and which opener is picked on each platform; it runs no real Weft or `explorer.exe`, nothing of Weft on Windows, and no path holding a comma.
- **15.** `state.mjs overlay` prints `python: python3` or `python: python` on a PC whose only Python comes from the Microsoft Store. CI does not use a real Store alias or Store Python.
- **16.** `secret.mjs`'s hidden prompt in the VS Code terminal, and in Git Bash's window on an older Git for Windows that gives it no pseudo console. CI feeds the value on stdin; the hidden prompt needs a real console.
- **17.** heavy's `os.freemem()` against Task Manager's "Available"; rg through `CLAUDE_CODE_EXECPATH` with `argv0`. CI tests heavy with injected memory figures; it does not compare them with Task Manager or run Claude Code's bundled rg.
- **18.** JSON a security audit writes through PowerShell cmdlets instead of Write; a full `/groundwork:security-audit` run on native Windows (validators tested in CI; no sandbox, so target code never runs). CI runs both validators on the Windows legs, including the `win32` branch; it runs no audit. A probe on a hosted Windows runner on 2026-11-23 found that PowerShell 5.1 writes UTF-16LE with a BOM through `Out-File` and redirection and the ANSI code page (cp1252 there) without a BOM through `Set-Content`, and that PowerShell 7 writes UTF-8 without a BOM all three ways, every way with CRLF line ends.
- **19.** WSL2 with the project under `/mnt/c`, and one repo driven from both WSL and Windows. CI has no WSL leg.
- **20.** The headless scenarios have never run on Windows. CI does not run the headless suite; it runs by hand on the Mac only.
- **21.** The PowerShell tool's default on Bedrock, Vertex and Foundry and with flag fetching off, and `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` turning it on there. CI checks that the stage-0 stop says the same sentence as the PowerShell tool line under Requirements in README; not the tool's default on those providers or with flag fetching off, nor what the variable does there.
- **22.** superpowers skills invoked by name on Windows without Git Bash (its SessionStart hook's context is not injected there). CI does not cover this.
- **23.** The guard hook on Windows: Claude Code starting node for it from the PowerShell tool and from Git Bash's Bash tool, and its deny of `cmd /c gh` and `Start-Process gh`. CI runs the guard on Bash and PowerShell command strings on every leg; not Claude Code calling it.

## Language

The install dialog asks for a language (default English). Change it later with `/config`, or with `/plugin configure groundwork@2yong-k`. Examples: English, Korean, Japanese.

The setting decides the language of the conversation and of every document groundwork writes from your answers: `CONTEXT.md`, ADRs, specs, plans, the handoff and ledger rows, template prose included. A project's `CLAUDE.md` line `- Docs language: <lang>` wins over the setting; if the two differ, groundwork says so once.

These stay English whatever the setting: files copied as they are (runbooks, gates, the status board, security levels), the markers that gates parse (`Status:`, `Resume at:`, `## Project profile`, `Milestone:`, and so on), code, identifiers and commit messages.

## Update

Either turn on auto-update: `/plugin` → Marketplaces → 2yong-k → Enable auto-update. Or update by hand:

```
claude plugin update groundwork@2yong-k
```

Then run `/reload-plugins` in the open session (or restart it) to load the new version.

Projects made by groundwork 1.0.0 or earlier move to node when `/groundwork:new` is typed in them: it shows the plan, asks one question and makes one commit per git. It refuses while a side branch (P8) is open: merge or tidy each side first with the commands it names, then type `/groundwork:new` again. Teammates update the plugin to 1.1.0 too, and merge or tidy their own open sides before pulling a moved `main`.

## How it works

| Stage | What it does | Rules |
|---|---|---|
| 0 State check | Reads the folder's artifacts to tell which stage it is in and reports the resume point. After the first task it resumes from the handoff and the active plan | `SKILL.md` |
| Overlay | For an existing project that `/groundwork:new` did not start (single repo or umbrella): read-only analysis, one question, then an overlay plan (move the docs, switch the gates on behind a violation baseline, add the missing baseline items) | `reference/overlay.md` · `templates/gates/baseline.mjs` |
| 1 Discovery interview | What are we building, written to `CONTEXT.md` | `SKILL.md` |
| 2 Skeleton interview | Project profile check, baseline, the modules that are on, ADRs, then the spec and plan | `reference/profile.md` · `baseline.md` · `client-forms.md` · `modules/P1.md`–`P10.md` |
| 3 Design interview | Only when there is a UI. A direction sheet with three directions, then a token lock | `reference/design-interview.md` |
| 4 Scaffold | Every gate green on an empty skeleton, then the first commit | `reference/baseline.md` · `baseline-scaffold.md` · `templates/` |
| 5 First task | Proposes one to three first tasks from the plan and waits for your pick | `SKILL.md` |

All paths in the Rules column are relative to `plugins/groundwork/skills/new/`.

Modules apply per project profile: the profile check decides which are on. The baseline applies to every project, as a subset per project form.

- **Modules:** P1 numbers and units, P2 multiple instances and async, P3 public surface, P4 AI pipeline, P5 i18n and URLs, P6 multiple apps, P7 external dependencies, P8 heavy operations kit, P9 money-moving keys, P10 search visibility. A multi-week project (P8) opens one side branch per plan and works in parallel.
- **Baseline:** B1 environment separation, B2 secrets, B3 strictness, B4 CI, B5 reads and failures, B6 minimum observability, B7 release model, B8 docs, B9 way of working, B10 supply chain, B11 detection and response, B12 hardening.
- **Forms:** single repo or umbrella (multi-repo); web, native app or webview shell.

## Skills

- `/groundwork:new [purpose]`: the kickoff described above. Typed by you only; the model never invokes it on its own.
- `/groundwork:security-audit`: a security review of a codebase, from a focused review up to a full audit. Typed by you only. The project's `security-levels.md` says at which points (first beta, real money, a trust-boundary change, and so on) to run it.
- `/groundwork:seo`: search visibility for any project, new or old: keyword and page planning, page and crawl audits with a bundled crawler, launch checklist, indexing diagnosis, site moves, measurement, AI search, the local engines that the service's languages call for (such as Naver, Yandex or Baidu) and app-store search. Typed by you, or started by Claude when you bring up search. It tells you what to do in a webmaster tool, DNS or a store console; it changes none of them.

There is also a `reference` skill that is not user-invocable; it only gives the paths of the modules and spec sections to a project's `CLAUDE.md` or spec that points at them.

## Dependency

superpowers by Jesse Vincent (MIT), installed as `superpowers@claude-plugins-official`. Tested with 7.0.2. If it is missing, `/groundwork:new` stops and asks you to run `/plugin install superpowers@claude-plugins-official`.

## License

[MIT](LICENSE)

`/groundwork:security-audit` is adapted from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT, commit `c1c8a8c`), with Windows support added. Its license is in the skill folder, `plugins/groundwork/skills/security-audit/LICENSE`.
