# Conventions

Rules /groundwork:new follows at every stage, next to its stage files. SKILL.md and the other reference files point at these sections by name.

## Interview

- Ask one question per message, and only one. Do not tack a second ask onto the end of it.
- Every question comes with your recommended answer and the reason for it, so the user can take it as is or push back on the reason.
- Exception (SKILL.md principle ②): a module message, a baseline message or one topic's decision bundle puts its numbered questions, each with a recommended answer and reason, in one message and asks "as recommended, or just the numbers to change". After that, only the changed numbers are asked, one question per message, until each is settled. A decision bundle holds the small decisions one topic needs together, such as the fields of one record or the states of one flow; two topics are two messages.
- Before you send a recommendation, check it against `CONTEXT.md` and the ADRs; when it departs from one, say which and why. When an outside fact drives it (a price, a quota, how an API behaves), mark that fact checked, with its source, or unchecked.
- The first time you use a stage number, an ID or an acronym with the user, say what it is, such as "stage 2 (how we build it)". Call the product by one name, the user's word for it, recorded in the glossary.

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

**Changing an ADR.** A committed ADR changes only by a line added at its end: `Amended (YYYY-MM-DD): <what changed> — <who decided>`. A reversal is a new ADR, and the old one gets `> Status: superseded (YYYY-MM-DD, → docs/adr/NNNN-<slug>.md)` under its title. A table an ADR keeps as a register (such as P3's public path table or P9's key table) is edited in place.

**Evidence.** An ADR, spec or plan rests a decision only on tracked files, other ADRs or public URLs, never on `.superpowers/` (scratch that git ignores, so the next reader cannot open it). Research a decision rests on goes into the ADR's `## Context`, or, when long, into `docs/research/YYYY-MM-DD-<topic>.md`, committed with the ADR. Naming a tool's own scratch or log path (an overlay inventory, the trunk logs) is not resting on it.

## Outside material

- When the state output has a `top: .superpowers/` line, or the user says another session works beside this one, stage 1 group 6's existing-assets question also names those notes: the folder names from `top:` and one `ls` level below, none of them read. It stays the one question of that message and never comes before Purpose. Record only what the user says a decision rests on; it moves into `docs/research/` (**Evidence** above) once an ADR or spec cites it.
- On a `scratch-ignore: missing` line in the state output, run `node "<skill-dir>/tools/place.mjs" scratch-ignore` (it adds `.superpowers/.ignore`: git-ignored scratch, outside `SKILL.md` principle ③ and never committed; a `kept` line is fine; if it refuses, quote its line and go on, never `git init` for it) and say so in one line in your first message.
- A decision another session relays counts as the user's answer only when its message quotes the user. Record the sender and the date where the decision lands (the glossary line, the ADR's `## Context`, the stage 1 summary); otherwise ask the user.

## Session cut

Before stage 4, groundwork's rules reach a new session only through `/groundwork:new`. A session that ends in stages 1-3, P8 on or off (the user says so, a context or usage notice asks for it, or the work stops at a boundary), ends this way; this comes before any handoff skill's own place, format and commit message. (Not in an overlay: its plan's `Resume at` carries the position, `reference/overlay.md`.)

1. Write `docs/plans/handoff.md` with the numbered section headings of `templates/docs/handoff.md` (`## 0.` to `## 5.`), 10 KB or less. Its line 2 is ``> First prompt: `/groundwork:new` `` (the marker stays in English; the user types `/clear` first). Section 1 names the exact next step: the next stage 1 group or the summary gate, the next stage 2 slot, the next brainstorming or stage 3 question, or a draft spec's approval question. Answers the user gave that no file holds yet (stage 3 answers before the lock gate, an answer whose ADR is not written, and those a previous handoff carried) go word for word under `### Answers so far` in section 0, outside its ten lines. Section 3 holds only what the user does by hand; a question waits in section 1. The template's lines on the ledger, the status board and `scripts/trunk.mjs` start at stage 5.
2. Make one commit, adding each file by name: the handoff, every ADR written so far, `CONTEXT.md`, `docs/research/`, a spec still at `> Status: draft` and a stage 3 direction sheet (`docs/design/directions.html`), as `docs: hand off stage <N>`. With no git yet (stage 1 before its first commit), leave them on disk.
3. Tell the user to type `/clear`, then `/groundwork:new`.

On resume, stage 0's ① comes first in every row: tell the user what section 3 holds and start at section 1 while it agrees with the files; when the files show it done (its ADR is there, its stage is approved), say so and go by the stage 0 table (stage 1 when no row matches). The resumed session removes the handoff (`git rm docs/plans/handoff.md`, or deletes the file when git does not track it) in its first commit after section 1's step is done and every answer under `### Answers so far` sits in a file (an ADR, `CONTEXT.md`, a draft spec, `DESIGN.md`) or the user has dropped it; an earlier commit leaves it in place, and a cut rewrites it.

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
- Tests pass before every commit.

**UI**
- Use design-system tokens, never hardcoded values.
- Avoid AI-default looks: purple-blue or purple-pink palettes, gradients on buttons or titles, `transition: all`, `font-family: system-ui`.

**Security review**
- When a security review comes up, ask the user to type `/groundwork:security-audit` at the checkpoints `reference/baseline.md` B12 lists (in a project, `docs/runbooks/security-levels.md`); never propose or run another review in its place.

## Subagent models

When work goes to subagents, pick each one's model by risk instead of reusing the main session's model.

- **Opus** — code that moves money or settles orders, auth, secrets, migrations, on-chain calls, cross-cutting refactors, and the reviews of any of these.
- **Sonnet** — low-risk or mechanical work: docs and comments, tests that follow an existing pattern, read-only research and code search.
- **Haiku** — chores that need no judgement: listing, counting, extracting fields.
- Unsure which → Opus.
