# Moving a project off the bash scripts of groundwork 1.0.0 or earlier

`SKILL.md` stage 0 step 2 sends you here. groundwork 1.0.0 or earlier copied bash gates (`.sh` files under `scripts/`), a bash trunk and a hook that calls them into every project it made; groundwork 1.1.0's steps and module docs give node commands instead (`node scripts/check.mjs`, `node scripts/trunk.mjs`). `node "<skill-dir>/tools/migrate.mjs"` with `plan`, `apply` or `undo` does the mechanical part of the move in each git of the project and keeps an undo record in that git's `.git` folder; you show its plan, ask the one question, carry what it cannot, run the gates and commit. Every command here is one program per call, run from the project root (the folder `/groundwork:new` was typed in), as **Commands** in `SKILL.md` says.

Wherever this file says to run undo (`node "<skill-dir>/tools/migrate.mjs" undo`), read its exit code. Exit 0: it restored every git that held a record (an `undone <key>: …` line each) or found nothing to undo; a git whose move was already committed (`migrate: <key> was committed (<sha7>); nothing to undo`) stays moved; the next `/groundwork:new` moves the rest. Exit 2: it stopped at the git its stderr names (`migrate: <key>: <reason>`, such as a file another program holds open), and that git and the ones after it are not fully restored. Show its stderr, tell the user the project is half moved and that undo must run again once the cause is cleared, report it as a groundwork bug, and change nothing else.

## When

From the state output:

- **Move** when all three hold: a `legacy:` line whose state (the third field of `legacy: <git> <path> <state> tracked|untracked`) is `pristine` or `edited`, or any `legacy-refs:` line; a project groundwork made (`profile: yes`, an umbrella root whose `CONTEXT.md` has the `## Project profile` table, or an `overlay-plan:` line); and `worktree: main`.
- `worktree: linked …`: say once that the move runs from the main checkout (a session opened there, typing `/groundwork:new`), then go on with stage 0 step 3.
- None of the three groundwork-made signs (bash scripts copied by hand into a project groundwork did not start): the overlay case. Go on with stage 0 step 3; `reference/overlay.md`'s moving-rules row has its T2 do this file's steps, with plan's lines in its analysis and no question of their own.

## Plan and the one question

Run `node "<skill-dir>/tools/migrate.mjs" plan`. It changes nothing.

- **Exit 1:** it printed `Refused:` blocks (a `Refused: <reason>` line, its indented steps, and last `Then type /groundwork:new again.`). Show them as printed and stop. Their reasons include a missing or old gitleaks or rg (with install lines), a side branch the bash trunk still has open (finished with `bash scripts/trunk.sh merge <name>` or `bash scripts/trunk.sh tidy`), `<path> has uncommitted changes`, `changes are staged` (in an umbrella repo `changes are staged in <key>`), `<path> exists and is not groundwork's 1.1.0 file` (`move or rename it first`), `<path> is a link or lies behind one`, `<path> is not UTF-8; save it as UTF-8`, `<path> is ignored by git here`, `<path> is read-only`, `<path> shares its name with groundwork's <path>` (`rename it, then run the move again`), and `<path> is edited and no commit here holds groundwork's copy to compare it with`. A refusal's path carries its repo folder (`<key>/…`); a path inside a `git <key>` block is relative to that git's folder. A step that runs `bash …scripts/trunk.sh …` runs through your Bash tool (Git Bash on Windows), never in PowerShell or cmd: groundwork 1.0.0 or earlier ran only under bash.
- **Exit 2:** show its stderr, stop, and report it as a groundwork bug.
- `migrate: nothing to move`: go on with stage 0 step 3.
- A block whose line is `applied, not committed (record <sha7>): commit it as printed by apply, or run undo`, or `stopped before the end (record <sha7>)`: an earlier move here did not finish. Settle it before anything else: when this session or the handoff shows the user approved that move and you were carrying it out, run apply again (it changes nothing in that git and prints its manual items and `commit:` line again) and go on from "Apply and manual items"; otherwise, and always for `stopped before the end`, run `node "<skill-dir>/tools/migrate.mjs" undo` and plan again.

Otherwise it printed `migrate: plan (nothing has changed)`, a `git <key>` block per git (repos in byte order, then `.`, the project root), the `old-gate:` line and `migrate: <g> gits to move, <m> manual items`. These lines and `<m>` are what you read before asking. For each `carry` line, run the `git diff` it names after `read it with: ` (in words, `read its diff from that commit to HEAD`: the same `git diff <sha7> HEAD -- <path>`, with `-C <key>` in a repo's block); read the file of each `manual` item. One you cannot carry into node with confidence ends the flow here, before anything changes: name the file and what blocks it, and tell the user they can drop the edit (restore groundwork's copy) or port it to node with you, then type `/groundwork:new` again.

Then one message in this shape (markers English, prose in the session language), with a line left out when it has nothing:

```text
groundwork 1.0.0 or earlier scripts found. Nothing has changed yet.

<key of each block, . for the project root>
  Scripts: <remove, place and replace lines, short: scripts/check-docs.sh → .mjs · …> · <hook line> · <wire line>
  Edited by you: <carry path> (+a −b: what the edit does) → carried into <its node script>
  Entry: <entry and alias lines>
  Shell-only commands: <q9 lines>
  Docs: <docs and ci lines: path n lines · …>
  Settings: <settings and attributes lines>
  Local only (not in git): <local lines>
  By hand: <every other manual item, and how you carry it>
  Left alone: <leave and keep lines, with their reasons> · <follow-up lines>
Checks: the gate runs before (bash) and after (node); nothing is committed unless both are green.
Commit: chore(groundwork): move the gate scripts from bash to node (one per git: repos first, the umbrella root last)
```

With `old-gate: not-on-this-os`, Checks says the bash gate does not run on this OS and the node gate runs after the move; for a git whose block has no `remove` or `carry` line it names only the node gate, as no old gate runs there. Commit names only the gits whose block ends `commit: chore(groundwork): …`; when none does, it says none (blocks ending `commit: none (local only)`: main holds the move already, only local files and the hook wiring change). Then ask, in the session language (in an English session, exactly this text): `Move them now? Recommended: yes — groundwork 1.1.0's steps and module docs give node commands, so the resume stops here otherwise; the project's bash scripts keep working on this machine until then.`

**Decline:** nothing changes. Tell the user the project's bash scripts keep working where bash runs and that typing `/groundwork:new` again moves them; stop.

## Old gate

- `old-gate: runnable`: run the gate each git had before the move, only in gits whose block has a `remove` or `carry` line. A code git: its gate as its `CLAUDE.md` names it (the done-gate line, such as `pnpm check` or `make check`); a chain of `&&`-joined commands is one call per part, in order, stopping at the first red. From an umbrella root, give the tool the repo folder (`pnpm --dir <repo> check`, `make -C <repo> check`), never `cd`. An umbrella root: `bash scripts/check-docs.sh`, then, when `docs/ledger.md` exists, `bash scripts/rg-none.sh -n '^\| (DEF|UX|REQ|SEC|DEBT)-[0-9]+ .{300}' docs/ledger.md`, as its hook runs them.
- A git whose block has only `local`, `wire`, `docs` or `settings` lines (a teammate's clone, whose root no longer has `scripts/check-docs.sh`) skips the old gate; the report says so.
- Red → stop before anything changes: the gate is red before the move; fix it as normal work first, then type `/groundwork:new` again.
- `old-gate: not-on-this-os` → skip it (the bash gate never ran on this OS); the report says so.

## Apply and manual items

Run `node "<skill-dir>/tools/migrate.mjs" apply`. It checks every git again, then in each one writes the undo record, does the mechanical part and stages it, printing a `git <key>` block (`created`, `removed`, `changed` and `local` paths, `hook` lines, `manual` items, the lines of `scripts/hooks.mjs`, then a `commit:` line) and last `migrate: applied in <g> gits; <m> manual items`.

- **Exit 0:** nothing by hand; go to "New gate".
- **Exit 2:** if it printed `Refused:` blocks, it checked every git before changing any and nothing changed: show them as printed and stop, as for plan, with no undo. Otherwise run `node "<skill-dir>/tools/migrate.mjs" undo`, stop, show the output and read it with "When the new gate is red" (its `scripts/hooks.mjs` lines, such as `FAIL hooks …`, count as the step `hooks`).
- **Exit 1:** the work is every `manual` line apply printed, under the `git <key>` it sits in. That list can hold more than plan counted, since apply also names each call of a bash script no rule converts. An item's path is relative to its git's folder (`.` for the project root, else the block's key). Carry each with Edit (Write only for a new file, such as `scripts/db-push.mjs`), then `git -C <folder> add <file>` for each file you changed, `<folder>` being the block's folder relative to the project root (`.` or its key); skip the `git add` for a path its block lists as `local`, or when the git's `commit:` line is `commit: nothing staged (…)`. For `manual CLAUDE.md: insert the Shell and Hooks lines`, copy the `- Shell:` and `- Hooks:` lines of `<skill-dir>/templates/CLAUDE.md.tmpl` (an umbrella root: `CLAUDE.umbrella.md.tmpl`) into that file's conventions, `{{cmd_check}}` written `node scripts/check.mjs`. Change only the files the items name: undo restores exactly those. One that is not carriable after all → `node "<skill-dir>/tools/migrate.mjs" undo`, then the stop of "Plan and the one question" (name what blocks).

## New gate

In every git of the move: `node scripts/check.mjs` in a single repo, `node <repo>/scripts/check.mjs` for each repo from an umbrella root, and `node scripts/check-docs.mjs` for the umbrella root. `verify` and `e2e` are not run: apply checked that every script their lists name exists. All green → "Commit and report". Red → `node "<skill-dir>/tools/migrate.mjs" undo`, stop, show the output and read it with "When the new gate is red".

## Commit and report

- Run each `commit:` command exactly as apply printed it (`git -C <top> commit -F <message file>`), in printed order: repos first, the umbrella root last. The new hook runs on each commit; if it refuses one, run undo (gits already committed stay; the next `/groundwork:new` moves the rest) and read its output as a red gate.
- `commit: commit what is staged in this git with the message file groundwork-migrate-msg.txt in its git folder` (in words, a path no quoting makes safe): give `git -C` the block's folder relative to the project root (`.` or its key), run `git -C <folder> rev-parse --git-path groundwork-migrate-msg.txt`, then `git -C <folder> commit -F <path>` with the path it printed, each quoted as **Commands** says. When that folder or path cannot be typed so, stop and ask the user to run that commit.
- `commit: nothing staged (…)` or `commit: none (…)`: no commit in that git.
- Report as the Commit rules say: `<short sha> <subject>` per git; the local-only files changed (`local` lines); follow-ups: user scripts left alone (`leave`), files kept (`keep`), `follow-up` lines, and an old gate that did not run (not on this OS, or a git with nothing to remove); after a move that committed, the teammate note of "Teammates".
- Then run `node "<skill-dir>/tools/state.mjs"` again and continue stage 0 with step 3.

## When the new gate is red

After undo, read the red output this way before calling it a groundwork bug. The failing step is the one `check.mjs` names in `check: <name> failed (exit <n>)`: `hooks`, or a step of that git's `scripts/check.json`, whose `run` names the script it runs. Apply's `hooks.mjs` lines count as the step `hooks`, and the umbrella root's own `node scripts/check-docs.mjs` run as the step running `scripts/check-docs.mjs`. A row applies when its step is the failing one and a line of the output starts, after any indent, with its text (each `<…>` stands for any value). These checks are stricter in 1.1.0 than the bash scripts were, so the project was red before without showing it: tell the user what the row says, as normal work to do before typing `/groundwork:new` again. The ID names the entry in groundwork's CHANGELOG at https://github.com/2yong-k/groundwork/blob/main/CHANGELOG.md.

| Failing step | Red output starts with | ID | Tell the user |
|---|---|---|---|
| `hooks` | `FAIL hooks core.hooksPath is <value>, not .githooks` | A1#24 | that path belongs to another tool; once it is retired, `git config core.hooksPath .githooks`, then `/groundwork:new` again |
| `hooks` | `FAIL hooks .githooks/pre-commit is committed without the exec bit` | A1#24 | `node scripts/hooks.mjs`, commit, then again |
| the step running `scripts/check-banned.mjs` | `<path>:<line>: <pattern>` (a CRLF or BOM `scripts/banned-patterns.txt`) | A1#15 | those patterns were read only in part before: fix the hits or mark them `banned-ok:` |
| the step running `scripts/check-docs.mjs` | `FAIL <docs>/ledger.md: <ID> row is over 300 characters` | A1#16 | shorten the row |

Any other red (another docs `FAIL` included) is a groundwork bug: say so and show the output. But when that git's old gate did not run (not on this OS, or a git with nothing to remove), a red no row explains may be the project's own on this machine: show it and name it as work to do before typing `/groundwork:new` again, not as a groundwork bug. Either way, once undo exited 0, say the project is as it was before the move, except the gits undo printed as `was committed`, which stay moved; the next `/groundwork:new` moves the rest.

## Teammates

After a teammate pulls a moved main, their clone still has local-only lines naming bash scripts (an umbrella repo's ignored `CLAUDE.md`) and an unwired hook path, so stage 0 sends them here too. The same flow runs with no commit: plan's blocks hold `local` and `wire` lines and end `commit: none (local only)`, apply's end `commit: nothing staged (local only)`; no old gate, no `git add`, and the report lists the local files.

A clone that pulled the moved main while it still holds work its bash trunk left (`Refused: side branch <name> was opened by the bash trunk.sh of groundwork 1.0.0 or earlier, which this checkout no longer has`, `Refused: a trunk.sh merge of <name> stopped half way here, and this checkout no longer has trunk.sh`, or a temp placement) or that is checked out on a branch from before the move (`Refused: HEAD predates the move main already holds`) gets a refusal, shown as "Plan and the one question" says. Its indented lines are steps that work in that clone, in printed order: each is one command run from the project root (after a label such as `merge main into it: `, the text that follows it) or a sentence to carry out by hand, and a line starting `or ` is the other choice for the line before it: run one of the two; then `/groundwork:new` again. A `bash ../<folder>-pre-move/scripts/trunk.sh merge <name>` line runs as "Plan and the one question" says for a `bash …scripts/trunk.sh …` step.

The plugin must be groundwork 1.1.0 (the `plugin:` line of the state output) in every teammate's Claude Code: an older one gives bash commands the moved project no longer has. So the report of a move that committed ends with the teammate note: every teammate updates the plugin, and merges or tidies their own side branches with their bash trunk, before pulling the moved main.
