# Changelog

## 1.1.0 — 2026-12-01

- Windows support, with or without Git Bash: the gates and the side-branch tool (P8) are Node scripts run as `node scripts/<name>.mjs`, and the skill's own checks run on Node too. Node 22 or newer is required; bash is not.
- Projects made by groundwork 1.0.0 or earlier are offered a move to node when `/groundwork:new` is typed in them: one question, one commit per git. It refuses while a side branch is open, and stops before changing anything when an edit cannot be carried; each refusal says what to do first. Teammates update the plugin to 1.1.0 too, and merge or tidy their own open sides before pulling the moved `main`.
- `.gitattributes` in the plugin and in new projects: LF on every OS.
- Hooks are wired per clone by the gate and by `node scripts/hooks.mjs`; `prepare` works under cmd.exe.
- The security-audit validators run on native Windows; what they guarantee and what they cannot is stated in the skill.
- CI runs on Linux, macOS, Windows with Git Bash, Windows with PowerShell only, and three containers (Alpine, Debian slim, the oldest supported git). Every leg must be green for a release.
- The development checks run from `run-all.mjs` instead of `run-all.sh` and run every step after a failure (RA-1).
- P9's contract-roles item names what operating covers (changing limits, unpausing, editing address lists) and keeps the role that adds admins free of it; 1.0.0 left operating unnamed, so a role table could fold it into the admin role or drop it; the role tests now check that the role that adds admins cannot operate or withdraw.
- The security-audit skill now ships the MIT license of its source, cloudflare/security-audit-skill (commit `c1c8a8c`), in its folder; 1.0.0 lacked it.
- Search visibility: a new profile question (P10) records how people find the project through search engines or app-store search, writes the costly-to-change decisions into an ADR and two rule lines, and scaffolds a search-ready web skeleton with an end-to-end check. A new skill, `/groundwork:seo`, plans keywords and pages, audits pages and crawls with a bundled crawler, and guides launch, indexing, site moves, measurement, AI search, local engines picked by the service's languages and app-store listings; Claude may also start it when search comes up, and projects made by groundwork 1.0.0 or earlier get it too. The crawler visits only the origin you name.
- A user-money web front end on Next.js keeps Cache Components off, so its nonce CSP no longer blocks Next's own scripts; the nonce goes only on the signed-in routes and every route with a money action.

### Behaviour changes

**Gates (A1)**

- A1#1 rg-none: bash scripts/rg-none.sh -> node scripts/rg-none.mjs; usage in node form. Same stems, one runtime.
- A1#1 check-banned: bash scripts/check-banned.sh -> node scripts/check-banned.mjs; usage in node form. Same stems, one runtime.
- A1#1 sync-tokens: bash scripts/sync-tokens.sh -> node scripts/sync-tokens.mjs; usage in node form; a failed sync step printed cp's own line -> sync-tokens: <code>: <path>. Same stems, one runtime; one message on every OS.
- A1#1 check-docs: bash scripts/check-docs.sh -> node scripts/check-docs.mjs. Same stems, one runtime.
- A1#1 baseline: bash scripts/baseline.sh -> node scripts/baseline.mjs; usage in node form; a .baseline that is a regular file was read as an empty list -> exit 2, cannot read .baseline/<gate>.txt (ENOTDIR). Same stems, one runtime; a list it cannot read fails closed.
- A1#1 heavy: bash scripts/heavy.sh -> node scripts/heavy.mjs; usage in node form. Same stems, one runtime.
- A1#2 gate: pnpm check, make check and package.json && chains -> node scripts/check.mjs with check.json lists (check, verify, e2e, install), a line per step, --list, --base, a not-found preflight (its install hint only when node_modules is missing, an install list exists and another list runs) and a Node floor guard. One entry in every shell; the failing step is named.
- A1#3 proc: a gate's git, rg or gitleaks could come from node_modules/.bin (under pnpm check) or, on Windows, from the current folder -> taken only from absolute PATH entries outside node_modules/.bin (.exe or .com on Windows), never from the current folder. A dependency bin or a planted git.exe must not stand in for the real tool.
- A1#4 proc: .cmd and .bat tools ran through whatever shell started the package script -> they run through %SystemRoot%\System32\cmd.exe /d /v:off /s /c with each argument quoted and its metacharacters escaped twice; an argument holding NUL, CR or LF is refused (exit 2). Node refuses .cmd and .bat without a shell, and a forwarding .cmd re-parses its arguments.
- A1#5 heavy: prefix heavy.sh: -> heavy: (HEAVY_SH_HELD keeps its name). The other gates use bare names.
- A1#6 heavy: a ps fallback, and pid 0 held a lock forever -> process.kill(pid, 0) only; a pid that is no positive integer is dead. EPERM means alive; busybox has no ps -p.
- A1#7 heavy: a bad HEAVY_POLL_S became a busy loop -> exit 2.
- A1#8 heavy: HUP while waiting releases the lock and exits 129. Closing a terminal or console sends it.
- A1#9 heavy: the command came from PATH -> <cwd>/node_modules/.bin first; the win32 default lock is named after the user. pnpm exec parity; Windows has no uid.
- A1#10 heavy: Windows had no memory reading (a warning, no wait) -> os.freemem(). The memory wait works on every OS.
- A1#11 baseline: --key was an ERE -> a JS regex on bytes; POSIX classes and dangling back-references exit 2; alternation is first-match. Node has no ERE engine; shipped keys unaffected.
- A1#12 baseline: keys from one merged stream -> from stdout and stderr apart (both still shown on stdout). Two pipes can split a key.
- A1#13 baseline: a Windows path src\a.ts was no key -> \ becomes / before file keys. On Windows such a path failed the gate.
- A1#14 baseline: git -c core.quotePath=false -> git -z. Names holding \ or " are read exactly.
- A1#15 check-banned: rg without --null, patterns read raw -> --null --path-separator /, a BOM and one CR per line dropped, a PCRE2 preflight, rg stderr kept off the hits; an unreadable patterns file passed silently (exit 0) -> exit 2 naming its fs code; a match rg printed in another form (an rg config's output flag) was reported line by line -> exit 2 naming RIPGREP_CONFIG_PATH. CRLF patterns passed silently and C:\ cut line numbers; a hit the gate cannot read must not pass.
- A1#16 check-docs: one CR per line dropped; ledger rows of 300+ characters after the ID fail; hash checks batched; tokens not glob-expanded; a docs folder or file that cannot be listed or read is a named FAIL; no trailing space after listed ids, ADR numbers and box lines. CRs from Windows editors, the ledger row check moving here from rg, Windows spawn cost, fail closed.
- A1#17 sync-tokens: hints said run sync-tokens.sh -> run node scripts/sync-tokens.mjs, a path holding a space or a shell metacharacter double-quoted, a path holding " % $ !, a backtick or a curly double quote named instead of a command (PowerShell reads curly quotes and Unicode blanks as syntax). The hint runs as typed in any shell.
- A1#18 build-tokens: a silent --check, a BOM broke JSON.parse, isMain compared raw strings -> prints tokens: <css>[, <ts>] match <src>, drops a BOM, isMain from lib/proc.mjs, usage in node form. Windows editors write a BOM, and a raw path compare could skip the check silently on Windows.
- A1#19 check-contrast: a BOM broke JSON.parse, isMain compared raw strings -> drops a BOM, isMain from lib/proc.mjs, usage in node form. Windows editors write a BOM, and a raw path compare could skip the check silently on Windows.
- A1#20 umbrella hook: bash scripts/check-docs.sh plus an rg-none ledger-row line -> node scripts/check-docs.mjs (ledger rows included) after a check that node is on the hook's PATH. No bash or rg needed.
- A1#21 P8 gate: the rg-none ledger row-length step -> dropped. check-docs.mjs measures ledger rows itself.
- A1#22 secret: the rotation runbook's sweep one-liner and printf | shasum -> node scripts/secret.mjs sweep <folders> (binaries too, a lowercase-hex form, a UTF-16LE form (Windows PowerShell 5.1 writes one with >), a file count, exit 2 on read errors) and fingerprint, value from a hidden prompt or stdin; the runbook moves in P5. The one-liner found nothing, silently, without python3 or in Git Bash.
- A1#23 package.json: "prepare": "git config core.hooksPath .githooks || true" and a shell db:push chain -> "… || exit 0" and node scripts/db-push.mjs. || true fails under cmd.exe; the chain needed &&, > and $(…).
- A1#24 gate: nothing wired the hook per clone -> check.mjs sets core.hooksPath=.githooks when unset, before any list, and fails on a foreign value or a hook committed 100644; outside a git work tree, or below the top of the git repository holding it, it prints a note, sets nothing and runs the list. Unwired clones committed secrets silently.
- A1#25 check-docs: a UTF-8 BOM hid a line-1 Status -> dropped. Windows editors write one.
- A1#26 baseline: the command came from the caller's PATH -> <top>/node_modules/.bin first, as pnpm exec did. Bare tool steps work in every shell.
- A1#27 heavy: a missing command exited 127 after the lock and memory waits -> exit 2 before the lock. A typo no longer waits.
- A1#28 pre-commit: the hint named brew and the release page -> gitleaks 8.19 or later via brew, winget or the Linux release binary, plus the README Requirements anchor. Each OS gets its install line, with the 8.19 floor README Requirements names.
- A1#29 heavy: a lock held by a zombie (a heavy run killed with its parent, handed to a container's PID 1 that is no init and never reaped) was waited on forever -> on Linux a zombie's pid, read from /proc, is dead. kill(pid, 0) still answers for a zombie.
- A1#30 baseline: the git top was the cwd's, so a run from an umbrella root wrapped the umbrella; it is now the git that holds scripts/baseline.mjs.

**P8 trunk (C)**

- C-1 trunk: bash scripts/trunk.sh, labels trunk.sh/heavy.sh -> node scripts/trunk.mjs, labels trunk.mjs/heavy.mjs/check-docs.mjs in every line and hint; the lib check also names check-docs.mjs and lib/proc.mjs, lib/text.mjs. One command form in every shell.
- C-2 trunk: printed paths as given -> display form (C:/… on win32, unchanged on POSIX). One form Read, Edit, PowerShell, Git Bash and git accept.
- C-3 trunk: hints quoted in POSIX single quotes -> bare or double quotes; a value holding " $ backtick % or ! or PowerShell's curly double quotes (U+201C, U+201D, U+201E) gets a sentence naming it instead of a command. Hints a human may type in cmd.exe.
- C-4 trunk: an umbrella side linked CLAUDE.md, docs and CONTEXT.md -> each repo worktree gets a generated, git-ignored CLAUDE.md stub importing the canonical one, the side folder holds no docs; open, merge and tidy stop or keep on an edited stub or a stray copy; merge stops at steps 2 and 5 on an edited stub or a stray copy in the side folder. No links on any OS.
- C-5 trunk: a CR or BOM in .gitignore, plans, the status board or the ledger changed what trunk read -> both are dropped per line. Files edited on Windows.
- C-6 trunk: a map.html without its data line gave an empty page and exit 0 -> Stop: could not write the map HTML, exit 1. A map.html saved with CRLF line ends hid its data line.
- C-7 trunk: a missing git failed later -> trunk: git not found on PATH; see the Requirements section of the groundwork README, exit 2; old node gets the floor line; a repo without scripts/check.mjs is the fail row no gate — <wt>/scripts/check.mjs is missing, a missing list no <list>, instead of install failed. One place to look.
- C-8 trunk: (new) -> Windows device names, < > | ", a trailing dot or space, and a name differing only by case from a branch are refused on every OS. A repo made on a Mac may be cloned on Windows.
- C-9 trunk: a lock's pid was judged anywhere -> the pid file carries a host tag; a lock from another system is refused, never broken, and lock refusals name since; the short view warns when worktree records of a repo were made by another git. One repo used from Windows and WSL; Windows reuses pids fast.
- C-10 trunk: SIGHUP and win32 SIGBREAK skipped the cleanup -> they run it and exit 129 and 143. A closed terminal or console no longer leaves state.
- C-11 trunk: a temp folder a killed merge's process held failed later as could not make the temp worktree -> Stop: .: temp removal failed — <path>: a process still holds a file there …. Windows file locks.
- C-12 trunk: install, verify and check ran under LC_ALL=C -> only git gets LC_ALL=C. A merge-time verify equals a hand-run one on every OS.
- C-13 trunk: page data escaped \b and \f as \u0008 and \u000c -> JSON.stringify short escapes. Same parsed data.
- C-14 trunk: non-ASCII paths in stop lines were git-quoted octal -> plain (-z parsing).
- C-15 trunk: plan file names compared as stored -> NFC first. macOS NFD file names vs NFC refs.
- C-16 trunk: (new) -> win32: trunk's git calls carry -c core.longpaths=true and open notes an unset core.longpaths once per repo. Side worktrees sit deeper.
- C-17 trunk: (new) -> under WSL, map also prints the page's Windows path. Opening it from Windows.
- C-18 trunk: (new) -> Windows node in a \\wsl$ or \\wsl.localhost folder, the shell's or the one trunk.mjs sits in, is refused. Its git records would not match WSL's.
- C-19 trunk: open's sibling note read Makefile and package.json -> also scripts/check.json; trunk runs node scripts/check.mjs install (when listed), then verify or check, through heavy.mjs when present, and reads lists from check.json by JSON parse; as check.mjs wires hooks first, a merge's gates set core.hooksPath=.githooks when it is unset and fail on a foreign value, as a hand run does. Gates live there.
- C-20 trunk: needed git 2.31 (--path-format=absolute) -> git 2.17; locked and prunable worktrees read from the filesystem. Older distro git.
- C-21 trunk: open rows and the next id came from rg and sort pipelines -> node scripts/trunk.mjs ledger and ledger next <PREFIX> (an umbrella's code repos' commit bodies included). One program per call.
- C-22 trunk: git found by bash lookup (cwd, relative PATH entries, node_modules/.bin) -> the trusted lookup of scripts/lib/proc.mjs (win32 .exe only). A planted git never runs.
- C-23 trunk: "cd <root>, then run again" -> "Run it again from <root>". Hints carry no cd.
- C-24 trunk: scripts/heavy.sh wrapped the gates when it held HEAVY_SH_HELD and printed old heavy.sh: not wrapped otherwise -> trunk wraps only in scripts/heavy.mjs and prints no heavy.sh note. No side carries bash gates after the move.
- C-25 trunk: a port was free when a /dev/tcp connect to it failed -> free when a 127.0.0.1 bind and close succeed and a connect does not complete within 1000 ms. Windows reports a refused loopback connect only after 1-2 s.
- C-26 trunk: a state dir that could not be made printed mkdir's own error, exit 2 -> Refused: cannot create the state dir <path> (<fs code>), exit 2, before any lock claim. One refusal form on every OS; the code names the cause.
- C-27 trunk: a lock held by a zombie refused every run -> on Linux a zombie's pid, read from /proc, is dead, as in A1#29. A container whose PID 1 is no init never reaps a killed run, and kill(pid, 0) still answers for a zombie.
- C-28 trunk: a link or env copy that failed after open made the worktrees printed its own error and open went on, exit 0 -> Stop: <key>: stub write failed (or env copy failed) — <path> (<fs code>) · fix it, then rerun open to resume, exit 1, after the stubs or copies made so far are named; open again picks up, and a copy whose mode or times could not be set is removed. A side without its stub or env file is not ready to work in.
- C-29 trunk: a lock from another system was refused with run again once it ends, or from that system -> the line also names the lock and says to remove it if that system is gone. A host name can change (a Mac on another network, a container made again), so a crashed run's lock may stay another system's for good.
- C-30 trunk: a commit touching only a non-ASCII path under docs/ counted as code (git quoted the path) and could mark its side suspect -> it counts as docs, as any other docs path does (-z parsing, the C-14 family).
- C-31 trunk: a milestone version listed twice in the status board's table printed a broken two-line milestone line -> the first row's name and staging QA, one line. A board edited by hand can repeat a row; the map shows one milestone per version.
- C-32 trunk: run from a folder that was removed (a session left in a side folder tidy took), open, merge and tidy ran after pwd's own error -> they refuse with Refused: run it from the root — the current folder is gone. Run it again from <root>, exit 2; the other commands run as before, git looked up from trunk's own folder. A removed folder is no place to work from.
- C-33 trunk: a trunk.sh reaching its lib/ through a link, or itself a link, ran on the git of the folder it was started from -> node follows links to its modules, so a trunk.mjs reaching them through a link refuses with trunk.mjs: <entry folder> reaches trunk through a link to <folder> — copy trunk.mjs and lib/ instead, exit 2. Through the link the root would be the other project's git.
- C-34 trunk: a reader of stderr that went away (tidy 2>&1 | head -1) ended the run by SIGPIPE, which could leave the lock and a half-done tidy -> stderr gets no more lines and the run goes on to its end and its exit, as with stdout; another stderr error is named once on stdout. Capping output is common in agent sessions.
- C-35 trunk: the refusal of a lock this system holds ended run again once it ends -> it also names the lock and says to remove it if pid <n> is no trunk run. Windows soon gives a killed holder's pid to another process, which can keep the lock looking held for good.
- C-36 trunk: a unit repo of an umbrella that tracks its CLAUDE.md made open print ln's error and go on, and every merge stop on that file -> open stops before making the side (for a side that is there, on its worktree's tracked file) and merge stops at steps 2 and 5, each with CLAUDE.md is tracked in <repo> — … Untrack it on main (git -C <repo> rm --cached CLAUDE.md, a CLAUDE.md line in .gitignore, one commit)[, then the same in the side worktree <path>], then run open again, or, when only the side branch tracks it, CLAUDE.md is tracked on the side branch in <path> — … Untrack it there (git -C <path> rm --cached CLAUDE.md, …), then run open again; no stub is written over a tracked path. Deleting the tracked file in the side would take the repo's rules off main at the merge.
- C-37 trunk: a dead merge's temp folder tidy could not remove printed rm's error and tidy exited 0 -> tidy prints C-11's Stop: .: temp removal failed — <path>: … line, still tidies the sides, and exits 1. A stop line means exit 1 everywhere else.
- C-38 trunk: a map page that could not be written printed the failing mkdir, awk or mv error above its Stop line -> nothing else is printed and the Stop line ends with the fs code; a map.html that cannot be read is named: Stop: could not write the map HTML — cannot read <map.html> (<fs code>). The cause sits in one line on every OS.

**Test entry (RA)**

- RA-1 run-all: run-all.sh stopped at the first failing step -> run-all.mjs runs every step and ends with run-all: failed: <steps>. One slow Windows run shows every red step.

**Security-audit validators (VA)**

- VA-1 validators: on native Windows both validators refused every input (OS no-follow and nonblocking input protection is unavailable) -> they read it through a win32 branch (lstat, read-only open, fstat identity) and refuse device, UNC and stream paths, symlinks, junctions to a drive-letter path, and files whose filesystem reports no file id, with three new messages. Node has no O_NOFOLLOW on Windows; the security-audit skill states what the branch cannot guarantee.

### Not yet checked on a real Windows PC

- **1.** A plugin install or update leaves LF files in the cache. CI checks a sparse clone of the plugin under `core.autocrlf=true`, not the installer. A probe on a hosted Windows runner on 2026-11-23 found no file with a CR in cone or non-cone sparse checkouts of the plugin.
- **2.** Claude in a real Windows session runs `/groundwork:new` to a green gate and first commit, with Git Bash (it may pick PowerShell) and without it; Claude runs `node "<plugin path>"` from the PowerShell tool; `node` is on PATH for the Bash tool's children. CI runs the same commands through sh, bash, zsh, cmd.exe, PowerShell 5.1 and 7, and the whole first-commit chain without Git Bash, but not through Claude.
- **3.** A Bash tool backed by MinGit `sh.exe` through `CLAUDE_CODE_GIT_BASH_PATH`. CI runs the hooks with a pinned MinGit on the `windows-pwsh` leg; no Bash tool is involved.
- **4.** Permission twins enforced; scoped Bash denies plus twins leave PowerShell on; settings written mid-session; `.exe`, `&` and `pwsh -c` forms; `Get-Content` against `Read` denies. CI checks that every Bash deny and ask rule has its PowerShell twin; it cannot show what Claude Code enforces.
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
- **15.** winget installs and the PATH refresh after install, with Claude Code started before it; `state.mjs preflight` lists `winget` in its `env:` line's `pm=` on a PC with winget (the WindowsApps alias is found by `lstat`); `state.mjs overlay` prints `python: python3` or `python: python` on a PC whose only Python comes from the Microsoft Store. CI checks on the Windows legs that a `winget.exe` link that does not resolve still counts in `pm=`; it does not install with winget, refresh PATH, or use a real Store alias or Store Python.
- **16.** `secret.mjs`'s hidden prompt in conhost, Windows Terminal, the VS Code terminal and mintty. CI feeds the value on stdin; the hidden prompt needs a real console.
- **17.** heavy's `os.freemem()` against Task Manager's "Available"; rg through `CLAUDE_CODE_EXECPATH` with `argv0`. CI tests heavy with injected memory figures; it does not compare them with Task Manager or run Claude Code's bundled rg.
- **18.** JSON a security audit writes through PowerShell cmdlets instead of Write; a full `/groundwork:security-audit` run on native Windows (validators tested in CI; no sandbox, so target code never runs). CI runs both validators on the Windows legs, including the `win32` branch; it runs no audit. A probe on a hosted Windows runner on 2026-11-23 found that PowerShell 5.1 writes UTF-16LE with a BOM through `Out-File` and redirection and the ANSI code page (cp1252 there) without a BOM through `Set-Content`, and that PowerShell 7 writes UTF-8 without a BOM all three ways, every way with CRLF line ends.
- **19.** WSL2 with the project under `/mnt/c`, and one repo driven from both WSL and Windows. CI has no WSL leg.
- **20.** The headless scenarios have never run on Windows. CI does not run the headless suite; it runs by hand on the Mac only.
- **21.** The PowerShell tool's default on Bedrock, Vertex and Foundry and with flag fetching off, and `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` turning it on; the stage-0 stop when Claude has neither shell tool. CI checks that the stage-0 stop says the same sentence as the PowerShell tool line under Requirements in README; not the tool's default on those providers or with flag fetching off, nor what the variable does.
- **22.** superpowers skills invoked by name on Windows without Git Bash (its SessionStart hook's context is not injected there). CI does not cover this.

## 1.0.0 — 2026-11-25

groundwork is a Claude Code plugin for the first day of a software project.

- `/groundwork:new`: in an empty folder, Claude interviews you, writes the project's documents from your answers, builds a working skeleton with its design locked in and gates that pass, then proposes the first task. In a project that already exists, it adds the same operating rules, gates and runbooks without deleting anything (the overlay). Typed again in a half-finished folder, it resumes from the stage where it stopped.
- `/groundwork:security-audit`: a security review of a codebase, from a focused review to a full audit with a findings report and a coverage ledger.
- Language setting (`language`, default English): the conversation and the documents written from your answers follow it; copied templates, markers, code and commit messages stay English.
- Runs on macOS and Linux; on Windows, use WSL. Needs `git`, `node` and `bash`. `/groundwork:new` no longer needs `jq` to record the plugin version in a project's `CLAUDE.md`.
- Depends on `superpowers@claude-plugins-official` (tested with 7.0.2).

### A project made with 0.1.x

Versions before 1.0.0 are not listed here. To bring a project made with one of them up to 1.0.0:

- Made with 0.1.0 or 0.1.1: in `docs/runbooks/release.md`, row 4 of the section 8 daily check also reads the daily memory maximum of the 7 days before. Below the alert threshold, a maximum that rose 3 days in a row while usage did not is a leak suspect: it goes into the ledger, and the limit is not raised for it.
- If the alert mailbox in the project's `CLAUDE.md` is a no-reply address (such as `…@users.noreply.github.com`), replace it with a mailbox you read.
- `bash scripts/trunk.sh help` now says that `map` prints the page's path and opens it in Weft only when the weft CLI is there, and a few comments in `scripts/lib/trunk/core.sh` and `.github/workflows/ci.yml` were reworded. They run as before, so there is nothing to carry over.
