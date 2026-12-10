---
name: reference
user-invocable: false
description: Use when a project's CLAUDE.md or spec tells you to read a groundwork module (P1–P10) or groundwork's spec sections, or when you look for groundwork's CHANGELOG. Gives the absolute paths of those files and the CHANGELOG's address.
---

Read a groundwork module with the Read tool at `${CLAUDE_PLUGIN_ROOT}/skills/new/reference/modules/P<n>.md` (n = 1–10).
Read groundwork's spec sections with the Read tool at `${CLAUDE_PLUGIN_ROOT}/skills/new/templates/spec-sections.md`.
Inside those files, `reference/…`, `templates/…` and `<skill-dir>/…` are under `${CLAUDE_PLUGIN_ROOT}/skills/new/`. Read or copy files from there, but never write that path into a project file: it changes with every plugin update.
groundwork's CHANGELOG is not in the plugin folder: read it at https://github.com/2yong-k/groundwork/blob/main/CHANGELOG.md (its 'A project made with <version> or earlier' sections say what an older project carries over).
If the project still holds the bash scripts of groundwork 1.0.0 or earlier (`.sh` gates under `scripts/` with no `.mjs` beside them), the module files give node commands it does not have yet: tell the user once that typing `/groundwork:new` in the project moves it to node, and until then use the commands its own `CLAUDE.md` and runbooks give.
