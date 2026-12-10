# Client version gate — stage 4

Stage 4 step 6 builds this. It is always on: never asked, no declined branch. A deploy reaches users quietly; a security fix raises a minimum the server enforces. Nothing is blocked until a person raises a minimum.
Not access control: a client can send any value; auth and RLS stay as they are. Fixed values, never asked: poll every 10 minutes, server cache 30 s, loop guard 60 s, OTA wait 20 s.

## A. Who gets it

- Every project with a client that talks to a server, as `reference/baseline.md` section B defines it. Out of scope gets nothing.
- Built from the form and stack, never from ADR `release-model` (J).
- Umbrella: judged for the project. Client repos get the client side and the e2e spec; the repo holding the minimum (server or Supabase migrations) gets the minimum, read path, refusal and raise script.

| Form or stack | Sections |
|---|---|
| Web · PWA | B, E, H |
| Expo app | B, F, H |
| Webview shell | F for the shell, E for the hosted web, H |
| Own server: Next.js route handlers, NestJS, FastAPI | C, D, H |
| Supabase called directly: PostgREST, client-called Edge Functions | C, D, I |
| Every project in scope: ids, header, minimum, read path, raise script | B, C, G |

## B. Version identity

- `js` = committer time of the built commit, UTC seconds: `BUILD_JS` (digits only) first, else the argv `["git", "show", "-s", "--format=%ct", "HEAD"]`; neither → the build fails (never `0`, never the clock). A build without `.git` gets `BUILD_JS` from its build step: stage 4 checks the deploy target's docs, sets it there, and the end report says where (J).
- Web: `next.config.ts` computes it once: `deploymentId` and the public build-time constant the client sends (through the config module's public schema; never injected at run time). `next start` reruns the file: there use the build's value (`generateBuildId` returns `js`; at phase `phase-production-server` read `.next/BUILD_ID`), never git or a failure. A set `NEXT_DEPLOYMENT_ID` beats the config: unset it (set by the host: turn that feature off). `data-dpl-id` is in the server HTML only: read a raw response, never the live DOM or devtools.
- Expo: `app.config.ts` computes it the same way into `extra.buildJs`; the app reads `Constants.expoConfig.extra.buildJs`; `eas.json` sets `cli.requireCommit: true`. No `EXPO_PUBLIC_` value (`eas update` reads only variables stored on Expo's servers).
- `build`: store build number (EAS `autoIncrement`) from `expo-application`; web sends `0`.
- Client ids: one shared constant; `web`, `ios`, `android`; extra apps take a prefix (`admin-web` for a P6 admin, `<repo>-ios`). Umbrella: the minimum's repo keeps the list, each client repo its own id, and the seed rows match.
- Header, verbatim: `X-Client-Version: <client>/<build>/<js>`, e.g. `web/0/1764650000`, `ios/42/1764650000`. Missing, unparsable or unknown → `<unknown>/0/0`, checked against the `web` row.
- Senders: set where the client object is built (Supabase `createClient` `global.headers`, the shared fetch or HTTP instance); the B5 helper on every call; server-side callers (SSR, Server Actions, jobs acting for a user) with their own build's id and `js`.
- Cross-origin API: the CORS allowed headers list `X-Client-Version` (Edge Functions too), the 426 carries the CORS headers, and a preflight (`OPTIONS`, sent without the header) is not checked; else the browser fails every call or hides the status.

## C. The minimum

- DB, verbatim: `client_min_version (client text primary key, min_build integer not null default 0, min_js bigint not null default 0, updated_at timestamptz not null default now(), reason text)`, in a new migration seeded with one zero row per client id; a new app adds its row by migration. With Supabase: RLS on in that migration, no policy, `anon` and `authenticated` grants revoked; only the raise script's connection writes it, and `client_version` returns the three columns as `security definer` (pinned `search_path`).
- No DB: `CLIENT_MIN_VERSION`, a server-only run-time value: an optional string in the config module's server schema that the gate parses as a JSON array of read-path rows. Unset = all `0`; unparsable counts as unreadable (allow, report through B6), never a boot failure. Raising = change it and restart.
- Read: `GET <api base>/client-version` (the B5 helper's base) → a bare JSON array of `{ "client": string, "min_build": number, "min_js": number }` (no `reason`, no `updated_at`), `Cache-Control: no-store`, no auth, exempt. The same shape from the table, the value, or (Supabase called directly) a view or function `client_version` readable by `anon` and `authenticated`, whose path ends `/client_version`; an own server's ends `/client-version`. Clients and the e2e spec accept either ending; clients fetch it with `cache: "no-store"`. With P3 on, an own server's read path is a row of the ADR's public path table, and a sign-in wrapper lists it among its exceptions; an approved ADR without it is the user's question before the commit.
- Server cache ≤ 30 s per instance. Failed read → last value read; none → allow and report through B6. Never refuse because the minimum is unreadable.

## D. Server refusal

- Refuse when `build` is below `min_build` or `js` is below `min_js` of the client's row (unknown → the `web` row).
- Response on an own server, verbatim: HTTP `426`, body `{"code":"client_outdated"}`, `Cache-Control: no-store`. PostgREST answers 426 with `code` `client_outdated` beside its own keys. Clients and tests check the status 426 and `code`; no text promises the exact body on PostgREST.
- Checked: route handlers under the API prefix, every NestJS and FastAPI route, PostgREST as `anon` or `authenticated`, client-called Edge Functions. Exempt by one named prefix list: webhooks, cron, health, `client-version`, any other route other servers call; navigations and RSC never reach it.
- A checked request with a missing or unparsable header is logged once through B6 with `client_version_missing` and its path, no user data; on PostgREST, through the pre-request function's `raise log`.
- Per stack:
  - Next.js: `withVersionGate(handler)` around every handler under the API prefix, the read and exempt ones included. `check` step, verbatim (fit the folder): `{"name": "version-gate-routes", "run": ["node", "scripts/rg-none.mjs", "--files-without-match", "withVersionGate", "app/api", "--glob", "route.ts"]}`. Place the `rg-none` bundle if it is not there and uncomment CI's ripgrep install step (`reference/baseline-scaffold.md` 'Filling `ci.yml`'). Then one `route.ts` without it must fail the gate (the 'Boundary import check' probe; it also catches an rg whose exit status differs).
  - NestJS: a global guard through `APP_GUARD`; it throws `HttpException` with the response `{ code: "client_outdated" }` and status 426, and sets `no-store`.
  - FastAPI: a dependency on the client routers (server-to-server routes on routers without it; the prefix list still names them); it raises its own exception class whose handler returns `JSONResponse` with the exact body, 426 and `no-store`. Never `HTTPException` (it answers `{"detail": …}`).
  - Supabase PostgREST: one pre-request function in its own migration, written after confirming through context7: the function form, `alter role authenticator set pgrst.db_pre_request = '<schema>.<function>'`, `notify pgrst, 'reload config'`, the `raise sqlstate 'PGRST'` shape, how the role reads with the project's key type, the read path's `request.path`. It reads `x-client-version`; checks only the roles `anon` and `authenticated` (an allowlist; another or unreadable role → pass); skips the read path; does one primary-key lookup (unknown → `web`). The lookup sits in its own inner block whose `exception when others` handler returns; the 426 is raised after that block (inside it, the handler would swallow the 426). `message` is JSON with `code` `client_outdated` and a `message`; `detail` is JSON with `status` 426 and `no-store` (`Cache-Control` in its `headers`); `search_path` is pinned for `security definer`. One pre-request function per role: if one exists, call the check from it.
  - Edge Functions: one shared check in each client-called function, first after the preflight answer.
- Known gaps (Auth, Storage, Realtime): the ADR known-gaps line from `templates/adr/release-model.md`; nothing to build.

## E. Web client

- Quiet path: `deploymentId`.
- Poll the read path at mount, on `visibilitychange` to visible, and every 10 minutes while visible; outdated by D's rule → version reload.
- B5 helper: the header on every call; a 426 → version reload, still returning the failure.
- Server Actions: one client wrapper; pure classifier true for an error whose message contains `failed-to-find-server-action` (the docs link Next.js puts in the error a stale action ID gets) and for a 426 response, false otherwise; true → version reload.
- Loop guard, for every version reload: at most one per 60 s per tab (sessionStorage timestamp); still outdated inside the window → the full-page notice, no more reloads; sessionStorage unusable → the notice, no reload.
- Notice: full page, `data-testid="version-notice"`; the wording is the builder's, in the docs language. A PWA follows this section (service-worker rule: `reference/client-forms.md`).

## F. Expo app and webview shell

- Quiet: default `checkAutomatically: ON_LOAD`; on `AppState` active, `checkForUpdateAsync` then `fetchUpdateAsync` (applies next launch).
- Hard, at launch and on `AppState` active: read, then the pure function, verbatim: `decideUpdate({ build, js }, row) → 'ok' | 'ota-now' | 'store'`: `build` below `min_build` → `store`; else `js` below `min_js` → `ota-now`; else `ok`; no row or no response → `ok`. A helper 426 runs the same.
- `store`: blocking screen, one button: `itms-apps://apps.apple.com/app/id<id>` or `market://details?id=<package>`, ids from app config.
- `ota-now`: blocking progress screen, `fetchUpdateAsync`, then `reloadAsync` only if it fetched a new update; none new, or none within 20 s → `store`; the runner takes the update functions and the wait as parameters.
- The root layout always renders `<Slot />` (Expo Router throws on a navigation made before it mounts). One group layout under it holds every route, sign-in and modals included, and returns the `store` or `ota-now` screen in place of its `<Stack>`, so back has nothing to pop: Android back leaves the app and iOS has no back gesture there; a deep link opened meanwhile lands in that group and shows the screen again. A shell's WebView and its back handler are unmounted while a gate shows.
- The root layout exports an `ErrorBoundary` that runs the same read and `decideUpdate` and returns the `store` or `ota-now` screen, else the error screen: a first screen that throws replaces the group layout before its read runs, and a build that crashes at launch is the one the minimum must reach.
- OTA off (user-money apps): `min_js` is never raised for its ids.
- Webview shell: F for the shell's native build and own JS, E for the hosted web; nothing passes between them.

## G. Raise script

- `scripts/release/raise-min-version.mjs` in the minimum's repo, in the version commit, under the guard-script rule of `docs/runbooks/release.md`; `run` from `scripts/lib/proc.mjs` as `scripts/db-push.mjs` does; `decideRaise` exported and the run behind `isMain(import.meta.url)`.
- Verbatim: `node scripts/release/raise-min-version.mjs --client <id> --min-js <n> --min-build <n> --live-js <n> --live-build <n> --headerless-24h <n> --reason <text>`. All required, and without a DB `--read-url <url>` too (the public read path; the script reads the current rows from it). An unknown id is refused. Live figures are the person's input (the runbook names each source); web uses `--min-build 0 --live-build 0`; `--headerless-24h` is the count of `client_version_missing` events in the last 24 hours (the B6 log; on PostgREST, the pre-request function's log).
- Verbatim, exported and pure: `decideRaise({ requested: { min_build, min_js }, live: { build, js }, firstRaise, headerless24h }) → { ok: true } | { ok: false, reason }`. It refuses either requested number above live; refuses a first raise (every row at 0) while `headerless24h` is above 0; allows lowering (the undo of a wrong raise).
- It refuses without a TTY; runs only after a typed phrase that repeats the figures and names the target (host or project); prints the row before and after; argv only. It uses the connection in the person's environment (prod, or staging for a rehearsal), never printed, stored or linked. DB: it changes the one row (`reason` and `updated_at` too) through the project's DB tool (Supabase: `reference/cli-wrapper.md` F). No DB: it prints the new `CLIENT_MIN_VERSION` to set on the host, then restart.
- No new deny rule: Claude cannot type the phrase.

## H. Tests

- Server, per stack, at the HTTP level (like B3's), six cases: below `min_js` → 426, `client_outdated`, `no-store`; below `min_build` on `ios` → 426; at or above both → passes; no header, minimum 0 → passes; exempt route, no header, minimum above 0 → passes; minimum store unreadable (the read throws or the value does not parse) → passes, one error through B6. Rows set through the seam the server reads; no cache carry-over.
- `decideRaise`: above live → refused; a first raise with headerless requests → refused; an allowed raise; an allowed lowering.
- Expo: `decideUpdate` → `ok`, `ota-now`, `store`, no row or no response → `ok`; the OTA runner: no update inside an injected short wait → `store`, a fetch with no new update → `store` and no reload; the header value `ios/42/1764650000` from id, build and `js`; a first screen that throws with `min_build` above the build → the store screen.
- Web: the classifier (an error whose message contains `failed-to-find-server-action` true, 426 true, other false).
- Client-called Edge Functions: a unit test of the shared check: below `min_js` → 426 `client_outdated`; no header with minimum 0 → passes.
- Web e2e (web, PWA, a shell's hosted web; native-only none): `node "<skill-dir>/tools/place.mjs" version-spec` (umbrella `--to <repo>`) writes `e2e/version.spec.ts`. Set its constants once; the defaults, verbatim: `CLIENT = "web"`, `DATA_ROUTE = "/"`, `NOTICE = '[data-testid="version-notice"]'`. A later run prints `kept (differs)` once a constant is changed (`same` while the defaults stand). Fit it like `a11y.spec.ts` (`reference/client-forms.md` section C); the `e2e` list's `playwright test` step runs it, no `check.json` edit. Cases: the raw `data-dpl-id` equals the sent `js`; a minimum above the build → one reload, the notice, no further load; a data call answered 426 → one reload.
- Runner: the project's unit runner in `check`; no JS runner (uv) → the `check` step `["node", "--test", "<test file>"]` for the raise test. Tests go under `tests/`.

## I. The `db` check list

Only with Supabase called directly.

- `scripts/check.json` list `db`: `["supabase", "start"]`, then the runner on the DB test folder (e.g. `["vitest", "run", "<db test folder>"]`), a folder the `check` test step does not pick up.
- Cases via PostgREST with the anon (publishable) key: below `min_js` → 426, `code` `client_outdated`; no header, minimum 0 → passes; the read path (`/client_version`) with no header and the minimum above 0 → passes and returns the raised row; an anon write to `client_min_version`, minimum 0 → refused, the row unchanged. URL and keys from the CLI's JSON status (argv; flags from `node scripts/cli.mjs supabase status --help`), through the config module's test guard (loopback only); rows set with the local secret key or DB URL, reset to 0 after.
- Not in `check`, `verify` or the P8 merge check; not `verify-db` (staging constraints); no `package.json` alias.
- Stage 4 step 9, with Docker running: `node scripts/check.mjs db` twice in a row (an already-running stack passes); else the report says it has not run.
- CI: the commented `db` job of `.github/workflows/ci.yml` runs `node scripts/check.mjs db`; uncomment it when CI runs Supabase (install line as for `e2e`).

## J. Commit, older docs, report

- One commit `feat: add the client version gate` with every file only the gate needs. Lines in files another stage-4 commit makes (`next.config.ts`, `app.config.ts`, `eas.json`, the B5 helper, the config module) ride with those commits.
- When the pieces go into a project whose docs predate them (groundwork 1.1.0 or earlier; stage 4 or overlay T3), the same commit appends what is missing: the ADR `release-model` lines that apply (`templates/adr/release-model.md`), the release runbook's `### Security fix: push out old versions` subsection and its `Minimum version` rollback row (`templates/docs/runbook-release.md`), and, in a repo that holds client code, the B5 line's client version clause (`templates/CLAUDE.md.tmpl`).
- End report: the client ids and where the minimum lives; where `BUILD_JS` is set in each deploy target's build step, or that the build has `.git`; that nothing is blocked until a person raises a minimum (`docs/runbooks/release.md`, Security fix); with Supabase called directly and the `db` job commented, verbatim "The DB refusal is tested locally only (the `db` job in `.github/workflows/ci.yml` stays commented until CI runs Supabase)." and whether `node scripts/check.mjs db` ran.
