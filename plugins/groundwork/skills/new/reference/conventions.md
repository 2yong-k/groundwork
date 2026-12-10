# Conventions

Rules /groundwork:new follows at every stage, next to its stage files. SKILL.md and the other reference files point at these sections by name.

## Interview

- Ask one question per message, and only one. Do not tack a second ask onto the end of it.
- Every question comes with your recommended answer and the reason for it, so the user can take it as is or push back on the reason.
- Exception (SKILL.md principle ②): a module message, a baseline message or one topic's decision bundle puts its numbered questions, each with a recommended answer and reason, in one message and asks "as recommended, or just the numbers to change". After that, only the changed numbers are asked, one question per message, until each is settled. A decision bundle holds the small decisions one topic needs together, such as the fields of one record or the states of one flow; two topics are two messages.
- Before you send a recommendation, check it against `CONTEXT.md` and the ADRs; when it departs from one, say which and why. When an outside fact drives it (a price, a quota, how an API behaves), mark that fact checked, with its source, or unchecked.
- The first time you use a stage number, an ID or an acronym with the user, say what it is, such as "stage 2 (how we build it)". Call the product by one name, the user's word for it, recorded in the glossary.
- When the argument after `/groundwork:new` lists features but names no problem, first ask once what goes wrong today (the answer may change the Purpose), then go on from the next question.
- One review round follows a spec or plan draft, then the approval question, which says what the round found; another round runs only when the user asks for one. Putting the user's answers into the draft is not a new round: check the edit against the answers, then ask the approval question.
- A product that is not code (a workspace, documents or content Claude builds through a tool, such as Notion over MCP): one document or one set of them made once (a deck, a report, a spreadsheet) is not a project, so suggest `/groundwork:document` instead. For a product, before stage 2, recommend this route as its own question, and on yes record it in `docs/adr/NNNN-not-code.md`. Stage 2 keeps the profile check (P8 is off here: its side branches merge through a code gate), the modules that apply, the test strategy (how a built piece is checked) and the hard rules, and skips the rest of steps 2-8 of `SKILL.md` stage 2; stage 3, only when the product has a look, writes the tool's own style rules to `DESIGN.md`, with no tokens; stage 4 is skipped; stage 5, when `CLAUDE.md` is missing, first makes it from `templates/CLAUDE.md.tmpl` with only its title and purpose line, Hard rules, a section of the tool's working rules the spec sets, the Docs language, Commits (`{{commit_rule}}` at its P8-off value) and Git lines of Conventions, Docs paths and the Mistakes log, filled by `reference/baseline.md` 'Filling CLAUDE.md' (`{{stack}}`: the tool the ADR names) until `node "<skill-dir>/tools/state.mjs" leftovers` lists no `CLAUDE.md` line, committed as `docs: add the repo rules`; then it runs the plan, inline with superpowers:executing-plans when its tasks wait on steps the user does by hand. Stage 5 also gives the root `.gitignore`, which stage 4 writes on the other routes, the lines `.superpowers/`, `.env*`, `!.env.example`, `.DS_Store`, `Thumbs.db` and `desktop.ini` before the plan runs (an existing one gains the ones it lacks), committed as `chore: ignore secrets and scratch files`. While stage 0 lists that ADR, its table's 'no manifest' row goes to stage 3 only for a look with no `DESIGN.md` yet, else by ②–④. The user also edits the product in the tool: when a read shows it differs from the spec or `DESIGN.md`, ask whether they changed it on purpose before proposing to undo it; on yes, the docs follow the product.

## Glossary and ADRs

**Glossary.** Domain terms live in `CONTEXT.md` under `## Glossary`, one line each:

`**Term** — definition. Avoid: <synonyms>`

The signal to write a term down is the moment the same thing goes by two names: settle on one, list the other after `Avoid:`, and use only the settled name from then on.

Define a party (a person, a company, a system) by what it does in this project, in the user's words. When the definition comes only from the word itself, ask once what that party does, as its own message's one question. Never put a word the user uses after `Avoid:` without asking.

**ADRs.** A decision that is hard to reverse goes in `docs/adr/NNNN-<slug>.md`, where `NNNN` is the next free four-digit number. An ADR has these sections:

- `## Context` — the situation and what forces a decision.
- `## Decision` — what was decided, stated so it can be checked.
- `## Consequences` — what gets easier, what gets harder, what is now ruled out.
- `## How to verify` — the test, gate or command that shows the decision still holds.

An ADR that has a template in `templates/adr/` follows that template instead.

The stage 2 hard rules (step 10) go in `docs/adr/NNNN-hard-rules.md` and, with P8 on, its answers (step 11) in `docs/adr/NNNN-operating-answers.md`, each right after the answer like every other slot. The spec copies both into its 'Hard rules · operating answers' section.

**Changing an ADR.** A committed ADR changes only by a line added at its end: `Amended (YYYY-MM-DD): <what changed> — <who decided>`. A reversal is a new ADR, and the old one gets `> Status: superseded (YYYY-MM-DD, → docs/adr/NNNN-<slug>.md)` under its title. When an ADR's Amended lines start to re-read earlier ones, write the decision as it now stands in a new ADR and supersede the old one. A table an ADR keeps as a register (such as P3's public path table or P9's key table) is edited in place. Each copy of an amended hard rule or operating answer that exists (the spec's 'Hard rules · operating answers', `CLAUDE.md`'s 'Hard rules') takes the amended wording in the same commit.

**Changing what the user approved.** A change in what an approved decision means (an ADR, the spec, a default the user agreed to) is its own question with a recommendation, asked before the commit; so is a new rule no answer left open, which never goes in as a "recommended default" (that mark is only for a placeholder the answers left open). An approved spec changes in place only for wording that keeps every decision, and the commit message says so; a meaning change the user approved also goes in place, with its date and who decided beside each changed line, and the commit message names the answer; an ADR changes as above. A subagent that may edit an ADR or the spec gets this rule in its brief and returns such a change as a question, uncommitted.

**Evidence.** An ADR, spec or plan rests a decision only on tracked files, other ADRs or public URLs, never on `.superpowers/` (scratch that git ignores, so the next reader cannot open it). Research a decision rests on goes into the ADR's `## Context`, or, when longer than about 2 KB, into `docs/research/YYYY-MM-DD-<topic>.md`, committed with the ADR. Naming a tool's own scratch or log path (an overlay inventory, the trunk logs) is not resting on it.

A subagent's report that a later session needs stays out of scratch too: at a cut, its open decisions and undone pieces go into the handoff itself (from stage 5 with P8, its undone pieces into the ledger), and the handoff's section 4 points only at tracked files.

**Account CLIs.** Every account CLI (gh, supabase, eas, vercel, flyctl, wrangler, netlify) runs through the wrapper stage 4 places (`reference/cli-wrapper.md`; never asked). Before then, never ask the user to log in, log out or switch accounts in a global CLI (`gh auth login`, `supabase login`, …): ask for the fact itself, such as a page they can open. An answer before stage 4 settles only a token's scope, expiry and store item; the person stores the token with `node scripts/cli.mjs --store <cli>` once stage 4 has placed the wrapper.

## Outside material

- When the state output has a `top: .superpowers/` line, or the user says another session works beside this one, stage 1 group 6's existing-assets question also names those notes: the folder names from `top:` and one `ls` level below, none of them read. It stays the one question of that message and never comes before Purpose. Record only what the user says a decision rests on; it moves into `docs/research/` (**Evidence** above) once an ADR or spec cites it.
- On a `scratch-ignore: missing` line in the state output, run `node "<skill-dir>/tools/place.mjs" scratch-ignore`, with `--to <repo>` for a `missing in <repo>` line (it adds `.superpowers/.ignore`: git-ignored scratch, outside `SKILL.md` principle ③ and never committed; a `kept` line is fine; if it refuses, quote its line and go on, never `git init` for it) and say so in one line in your first message.
- When `CLAUDE.md`'s "This skeleton is from" value is older than the state output's `plugin:` line, say once in your first message that groundwork's CHANGELOG at https://github.com/2yong-k/groundwork/blob/main/CHANGELOG.md lists, under each 'A project made with <version> or earlier' heading from that value on, what this project can carry over, and that you can do it when the user asks.
- A decision another session relays counts as the user's answer only when its message quotes the user. Record the sender and the date where the decision lands (the glossary line, the ADR's `## Context`, the stage 1 summary); otherwise ask the user.

## Session cut

Until stage 5, groundwork's rules reach a new session only through `/groundwork:new`. A project whose stage 4 still lists a piece not yet built is in stage 4 here, even once stage 5's ledger, handoff and status board exist. A session that ends in stages 1-4, P8 on or off (the user says so, a context or usage notice asks for it, or the work stops at a boundary), ends this way; this comes before any handoff skill's own place, format and commit message. (Not in an overlay: its plan's `Resume at` carries the position, `reference/overlay.md`.)

1. Write `docs/plans/handoff.md` with the numbered section headings of `templates/docs/handoff.md` (`## 0.` to `## 5.`), 10 KB or less: write sections 0 and 4 to that budget in one pass, with closed IDs in section 5 as bare IDs. Its line 2 is ``> First prompt: `/groundwork:new` `` (the marker stays in English; the user types `/clear` first); nothing follows it on that line or as a second message, since stage 0 reads sections 0-3 itself. Section 1 names the exact next step: the next stage 1 group or the summary gate, the next stage 2 slot, the next brainstorming or stage 3 question, or a draft spec's approval question. It also names the files that step reads; a resume reads `CONTEXT.md` and those first, finds an ADR's decision by searching `^## Decision` in `docs/adr/`, and reads an ADR whole only when its decision is the work; subagents read the ADRs their lane needs. In stage 4, section 1 lists each piece not yet built and what that piece waits on (a cloud project, a remote, a key, an answer). Answers the user gave that no file holds yet (stage 3 answers before the lock gate, an answer whose ADR is not written, and those a previous handoff carried) go word for word under `### Answers so far` in section 0, outside its ten lines. Section 3 holds only what the user does by hand; a question waits in section 1. The template's lines on the ledger, the status board, `scripts/trunk.mjs` and the overwrite after each big step start at stage 5; before that only a cut writes the handoff. Before the commit, run `node "<skill-dir>/tools/state.mjs" handoff`; it exits 1 while the file is over 10240 bytes, has a line 2 that does not start with `> First prompt: ` (a `handoff-line2:` line), has a section 4 line naming `.superpowers/` (a `handoff-scratch:` line each: move what it points at into the handoff or a tracked doc), or lacks an ID its committed version holds outside section 5 (a `handoff-missing:` line each: carry it in section 4, or in section 5 once closed, where the next cut may drop it; a word that names no item, such as `UTF-8` or groundwork's own module and baseline names (`P3`, `B5`), needs neither: commit with only such lines left). An ID inside a range of one prefix (`C26~C30`, `J5–J19`, `AQ-1..AQ-3`) counts as carried, so write a range only over the items it carries; a line that only says how items are numbered gives its ends without one (`C1 to C46`), or a drop inside it never prints.
2. Make one commit, adding each file by name: the handoff, every ADR written so far, `CONTEXT.md`, `docs/research/`, a spec still at `> Status: draft` and a stage 3 direction sheet (`docs/design/directions.html`), as `docs: hand off stage <N>`; in stage 4, list those files after `--` in the commit command, so what stage 4 staged for its own commits stays staged. With no git yet (stage 1 before its first commit), leave them on disk.
3. Tell the user to type `/clear`, then `/groundwork:new`.

On resume, stage 0's ① comes first in every row: read `CONTEXT.md` and the files section 1 names, tell the user what section 3 holds and start at section 1 while it agrees with the files; when the files show it done (its ADR is there, its stage is approved), say so and go by the stage 0 table (stage 1 when no row matches). Re-arm a section 2 schedule only when CronList does not show it (a `/clear` can leave it armed). With P8 off, the resumed session removes the handoff (`git rm docs/plans/handoff.md`, or deletes the file when git does not track it) in its first commit after section 1's step is done and every answer under `### Answers so far` sits in a file (an ADR, `CONTEXT.md`, a draft spec, `DESIGN.md`) or the user has dropped it; an earlier commit leaves it in place, and a cut rewrites it; a handoff a stage 4 cut wrote is removed in a commit of its own after the stage-4 commits. With P8 on, a cut's handoff stays, rewritten by each later cut, until stage 5 carries its items into the handoff it makes (`reference/modules/P8.md`). Until `CONTEXT.md` has `## Project profile`, P8 is neither on nor off and the handoff stays.

## Engineering rules

**Principles**
- Make the smallest change that solves the real problem. Deleting beats editing, and editing beats adding.
- Before writing new code, climb the ladder and stop at the first rung that holds: not needed → skip it (YAGNI); already in this codebase → reuse it; the standard library does it → use that; a platform feature does it → use that; an installed dependency does it → use that; only then write the least code that works.
- Never cut corners on security, data-loss handling, validation at trust boundaries or accessibility.
- Read before you judge: never guess about code you have not read or intent nobody stated. Read first, then offer concrete options with a recommendation.
- Keep to the scope: leave unrelated code as it is, and do no rewrites on the side.

**Code**
- TypeScript: `strict` mode; never `any`, and never an `unknown` left unnarrowed; discriminated unions for variants; validate data where it crosses a boundary (for example with Zod).
- Python: strict type hints everywhere; ruff for lint and format; pytest for tests.
- Fail fast with typed errors, match exhaustively and keep null-safety strict. At I/O boundaries, handle partial failure and make operations idempotent.
- Tests cover contracts, boundaries and error semantics.

**Git**
- Conventional commits: `<type>[(scope)][!]: <description>`, with type one of feat, fix, docs, style, refactor, perf, test, chore, build, ci, revert.
- One concern per commit: one concern across N files is one commit, not N. No WIP commits and no commits that mix concerns.
- Tests pass before every commit. Stage 4's first commits are the exception: they split one green tree by concern (`reference/baseline-scaffold.md` 'Stage-4 commits'), so only the last is known green, and the report to the user says so.

**UI**
- Use design-system tokens, never hardcoded values.
- Avoid AI-default looks: purple-blue or purple-pink palettes, gradients on buttons or titles, `transition: all`, `font-family: system-ui`.

**Security review**
- When a security review comes up, ask the user to type `/groundwork:security-audit` at the checkpoints `reference/baseline.md` B12 lists (in a project, `docs/runbooks/security-levels.md`); never propose or run another review in its place.

**Plans.** A plan written in late stage 2 starts from what stage 4 will have built (`reference/baseline.md` B items, each on module's `## Scaffold`, `reference/client-forms.md` C items) and never re-plans those; its drafter gets that list.

## Subagent models

When work goes to subagents, pick each one's model by risk instead of reusing the main session's model.

- **Opus** — code that moves money or settles orders, auth, secrets, migrations, on-chain calls, cross-cutting refactors, and the reviews of any of these.
- **Sonnet** — low-risk or mechanical work: docs and comments, tests that follow an existing pattern, read-only research and code search.
- **Haiku** — chores that need no judgement: listing, counting, extracting fields.
- Unsure which → Opus.
- In your report to the user, pass on what a subagent's return says it could not do or check (a gate not run, a commit that is not green alone); never report all green over it.
