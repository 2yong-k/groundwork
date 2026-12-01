# Baseline security — stage 4 incident runbook · supply chain

Two stage-4 sections of `reference/baseline-scaffold.md`, moved here whole; that file keeps their headings and points here. The B11 "signal 4" they name is its 'Alerts and audit log (B11)'.

### Filling the incident runbook and hardening table (`templates/docs/runbook-incident.md` · `templates/docs/security-levels.md`)

| Placeholder | Value |
|---|---|
| `{{status_notice_channel}}` | How users are notified (status page · in-app notice · mail). If unknown, `tbd — set before checkpoint 1` |
| `{{risk_table_rows}}` | The rows of the spec section 'Security — risky-feature table' as they are. If the spec has no such table, one row with only `tbd — listed here before the first risky feature` in the feature cell. Types whose section 0 is deleted leave it unfilled |
| `{{restore_steps}}` | The restore order from the backup method in the stage 2 data · storage answer. If unknown, `tbd — set before checkpoint 1` |
| `{{cloud_audit_alert_steps}}` | The steps that turn on audit-log alerts, found in stage 4 from the deploy platform's docs (B11 "signal 4" below). If the platform's built-in features cannot do it, write `not possible — hardening table` and add a line to ②. Types whose `(signal 4)` lines are deleted leave it unfilled |
| `{{audit_money_threshold}}` | The amount in P9 answer 2 (the entrusted-money level that calls for an external audit). If item 2 was not asked (no operator key) or the answer has no amount, `tbd — set before checkpoint 1`. With P9 off that line is deleted, so it is not filled |

- The runbook keeps sections per type: server · API all of them (C only with P9 on, E only with a user-money web front end) · UI · CLI · library B · End · Log (a UI that is a user-money front end also 0 · C, on the web also E) · infra · contract A · B (C too with P9) · End · Log. The hardening table deletes from ② · ③ · the account table the lines whose tag (the parenthesis at the very start of the line) names something that is off — `(alert function)` · `(signal 4)` are deleted by types whose B11 cell in `reference/baseline.md` section B lacks them, `(deploy)` by types with an empty B7 cell (a CLI · library that does not deploy), `(daily watch)` by projects with no `security-watch.yml` (infra · contract with no package manager). Phrase tags in ① delete only that phrase.
- Copy the two files to `docs/runbooks/incident.md` · `docs/runbooks/security-levels.md` in one commit `docs: add incident and security-level runbooks` (with a release runbook, include it: `docs: add incident, security-level and release runbooks`). Umbrella mode keeps a single set in the umbrella `docs/runbooks/` (sections · lines kept as the union over the repo kinds) and commits it in the umbrella git.
- In the **stage 4 end report**, include the ③ "Now" list of `docs/runbooks/security-levels.md`.

### Supply-chain settings (B10)

| Tool | File | Setting |
|---|---|---|
| pnpm | `pnpm-workspace.yaml` (even with a single package) | `minimumReleaseAge: 4320` (3 days after publishing) · under `allowBuilds:`, `<name>: true` or `false`, with a reason comment per line |
| pnpm | `package.json` | `"packageManager": "pnpm@<exact version>"`, 10.26 or later (lower, and the settings above are silently ignored) |
| uv | `pyproject.toml` `[tool.uv]` | `exclude-newer = "3 days"`, uv 0.9.25 or later (below 0.9.17 it cannot parse this value, below 0.9.25 the `= false` of the exception below) |
| CI actions | `.github/workflows/*.yml` | Every `uses:` is a 40-character commit SHA + a `# v<version>` comment (never a tag alone). Container base images use an `@sha256:` digest |
| Docker | `Dockerfile` · `.github/dependabot.yml` | `FROM` is `<image>:<tag>@sha256:<digest>` (with a tag alone you never notice when updates to that tag quietly stop). Updates come as PRs opened by `package-ecosystem: "docker"` · `interval: "weekly"` · `cooldown: default-days: 3` in `dependabot.yml` — Dependabot alerts do not look at images. Dependabot can fix only the first `FROM`, so with several stages align the rest in that PR |
| Web fonts | The framework's font config | Keep the font files in the repo and load them locally (e.g. Next.js: `next/font/local` instead of `next/font/google`). If the build fetches remote fonts, it breaks when the remote is slow or blocked |

- **Set these before the first install.** Run generators with the option that skips installing (`create-next-app --skip-install` · `create-expo-app --no-install`), create the config files, then install. If it is already installed, delete the lockfile and `node_modules` and reinstall.
- **If install fails because of the hold, do not turn the setting off.** Pin the newest version published more than 3 days ago (the only exception is an urgent security patch, as below).
- **On `ERR_PNPM_IGNORED_BUILDS`**, check whether that package really needs its build (native binaries, etc.) and set true/false in `allowBuilds`. If unsure, set false and watch the gate. Never use `dangerouslyAllowAllBuilds`.
- **The only exception is an urgent security patch:** pnpm `minimumReleaseAgeExclude: ["<name>@<version>"]` · uv `exclude-newer-package = { <name> = false }` + pin the dependency as `<name>==<version>`, both with a removal-date comment. Delete both after 3 days. Procedure: `docs/runbooks/incident.md` B-1.
- **Daily watch** (`security-watch.yml`): 20:37 UTC + manual runs (it avoids the top of the hour, when GitHub delays or drops scheduled runs). On failure GitHub sends a workflow failure mail. The recipient is whoever last edited the cron line, and a public repo's schedule turns off after 60 days without activity → check both in `docs/runbooks/security-levels.md` ③. The `audit` job of `ci.yml` (on push) stays as it is.
- **Commits:** the config files go in `chore: bootstrap project skeleton`, the workflow in `ci: add the daily security watch`.
