# Required spec sections
Status: in use
Date: YYYY-MM-DD

For each module that is on, the spec must have the sections below. When calling brainstorming, pick only the sections of the modules that are on and pass them as the instruction "include this section in the spec". A spec with an empty section is not complete. For a server · API or a user-money front end, pass the 'Security — risky-feature table' section whatever the modules. Always pass the 'Hard rules · operating answers' section for the kickoff spec. If the stage 2 auth answer is 'needed', pass the 'Auth — session · permission lifetime' section too. A native app · webview shell, or a client that talks to a server (`reference/baseline.md` section B), passes the 'Client versions' section too. With a UI, pass the 'Overlays and back' section too.

## Hard rules · operating answers
- Write the stage 2 hard rules (never do these) exactly as given.
- The alert mail address (baseline answer 3). If P8 is on, the answers on the ledger · handoff · heavy-command lock and the cap on concurrent agents · push bundles and the CI minutes budget.
- Copy the hard rules and the P8 answers from the `hard-rules` and `operating-answers` ADRs (stage 2 steps 10-11). The stage 4 `CLAUDE.md` and the stage 5 ledger · handoff read them from here.

## Security — risky-feature table
- Risky feature = moving money · assets · changing permissions · exporting or deleting data in bulk · automation that sends outward with no person involved.
- Table: feature · worst case · limit · anomaly signs (B11 signal no.) · who loses if it stops · auto stop (yes/no) · how to turn it back on.
- Auto stop is set per feature by asking "who loses if it stops".
  - A feature whose stop suddenly cuts users off and hurts them → keep it running and only send mail.
  - A feature whose stop hurts only the operator → it stops itself and sends mail.
  - User money leaving right now → stop.
  - If you decide against this rule, write `[judgement]` and the reason in that cell.
- In stage 4 the rows of this table move to the `docs/runbooks/incident.md` risky-feature table. From then on that table holds the current values.

## Auth — session · permission lifetime
- One verification point: HTTP · websockets · every call point that verifies on its own pass through the same verification function. A client SDK's block only hides the screen.
- With an external auth provider, verify only with the provider's public keys (JWKS), or, in test mode only, with the public key of a key pair the test-mode server makes in memory, and add no shared-secret verification path. A token whose auth is not finished (second factor · device-registration-pending scope) is refused by the server even when its signature is valid.
- Lifetime: an absolute session expiry (refreshing never takes it past this time from the first login). Allowlists · roles · API key revocation are read again on every request, not once at login.
- Revocation: the path that cuts the sessions of one person · everyone and what survives the cut (refresh tokens · open websockets), and what to cut when the auth provider is breached. Disabling keys · sessions in incident runbook A uses this path.
- When linking accounts with OAuth, bind `state` to the session that started it and check it in the callback.
- Every path that takes an id checks on the server that the resource (wallet addresses · posts · threads included) belongs to the caller.
- With a web UI, `e2e/back.spec.ts` signs in through test mode, or through the way an ADR chose when that way adds no route; other projects add no test-only route. Every route only test mode serves (the sign-in, and any that makes data for `prepare`) is a POST that answers 404 unless test mode is on and the environment name is local, both read on each request; it acts only on accounts this test-mode server created (their ids kept in memory) and only with a new user's rights, never crediting a balance or making a paid or confirmed money record; an entry that needs more rights or such data sets them from the test process in the e2e database, at the address the e2e run gives its server. With the app's own sessions or a provider run locally (Supabase), the route creates the account and sets its session through that code directly, with no key and no email, code or wallet step. With an outside provider that does not run locally, the test-mode server makes a key pair in memory when it starts, held once per process (on `globalThis`, since Next.js loads `proxy.ts` as its own module instance) and never written to a file, an env value or the repo; the route signs with it, and the one verification function picks its key set by mode with no fallback. Signed-in screens read sign-in state through one project hook fed by the server's session, a cookie that API calls carry in every mode (the provider's httpOnly cookie, or the app's own made after the server verifies the provider's token); the provider SDK signs in and acts for the wallet, and when it reports a user other than the session's, the client ends the server session, and a wallet action starts only while the SDK's user is the session's; the logout control reads that hook, and on the web the hook writes the `data-user` that the `pageshow` check of `DESIGN.md` 'Overlays and back' compares. The client never branches on test mode (no public test flag in the bundle). 1 test calls each test-only route with test mode off in the development and production modes, and with test mode on and the environment named staging, the e2e run's other values set: each answers 404, and a session signed by a fresh key is refused.

## P1 — Money flow and rounding points
- Draw the path money comes in and goes out from start to end (who, where, in which unit).
- Representation: integer minor units. Transmitted as a string or bigint. No floating point.
- Put every point where rounding happens in a table: point · direction (up/down) · who loses · the function used.
- Pick one ratio scale (0..1 or 0..100) and convert only on screen.
- Business values (fees · rewards · limits) in one table: where the value lives (one source) · copy to fix along with a change · deploy order.
- Results of actions that move money: not sent · sent (unconfirmed) · confirmed, the three states and the user's screen in each; the record that guards 'once', the step that creates it, who may read it, what back, reload and a second tab show, and the server test of the fulfil step (ADR `numbers-and-units` 'How to verify').
- Refund and return policy (when it sells): the countries it sells in and, for each, the refund, return and withdrawal rules the operator follows (deadline, partial refunds, who pays return shipping).

## P2 — States · deadlines · operator actions table
- A state table of long-running flows: state · entry condition · deadline · what happens when the deadline passes.
- Per state, the actions an operator can take and the permission needed.
- Outbox for messages to send, idempotency keys for received messages, the cycle of reconciliation jobs and what happens on a mismatch.
- How long finished outbox rows and received message ids are kept (longer than the longest period the other side can resend) and the cleanup job that deletes them.
- For what is deducted first (daily limits · quotas · reservations), a column for giving it back when a job fails, is cancelled or is an orphaned run: what is deducted when and on which path it is returned. If it cannot be returned, deduct after success.
- Scheduled job list: name · cycle · resolution (take user-visible scheduled times only in units the executing job can actually meet — every 5 minutes for a job that runs every 5 minutes) · how duplicate runs are prevented · failure alert.

## P3 — Per-endpoint permissions · invariants table
- Every endpoint (HTTP · websocket · upload · proxy), one line each: path · who calls it (anonymous/logged in/admin/service) · where ownership is checked · request count · body size limits · invariants that must always hold.
- For paths reachable anonymously, write the answer to the threat question (who can call what, how much).
- DB access default: row-level default deny and the list of exceptions.

## P4 — Output validation · caps · human review
- Per AI output: schema and value ranges · behavior on validation failure · fields not trusted.
- The criteria for sending low-confidence results to human review, and the review screen.
- Caps: call count · time · cost (per item · per day). How it stops when over.
- Data lifetime: idempotent loading with stable ids · retention period. The usage log format per call.
- The list of judgements · tool calls that external content (web · documents · user posts) reaches, and the server-validation · human-approval point of each.

## P5 — URL · language rules
- URL strategy: path prefix `/[lang]`, whether the default language may go unprefixed, hreflang · sitemap.
- The list of supported languages and how to add one. User content language is stored as data.
- Time: stored in UTC, shown in the viewer's locale. CJK font rules.

## P6 — Shared contracts
- What the apps share, in a table: where the brand · token source lives · the single schema of contract types · how to import it and pin its version.
- The order when a contract changes (source → generate → each app) and the compatibility period.

## P7 — Adapter boundaries and exit
- Per dependency: role · adapter folder and neutral interface · how to swap in a fake.
- Fallbacks and kill switches. Exit plan (candidates · switching order · start signal).
- Whether it is registered in `docs/vendors.md`.

## P9 — Key table · limits · role table
- Key table: key · what it can do · where it is kept · code path that uses it · source of the values it signs.
- Hourly/daily limits and the hot wallet cap.
- How receiving addresses are registered.
- The money-action stop switch and how to turn it back on.
- (contract) Role table and pause procedure.
- (user-money actions) Step-up gate and sponsorship policy · value ranges · signing request format · list of external code on the page origin (for a native app, external SDKs bundled into the app).

## P10 — Search visibility
- Page types table: type · URL pattern · sample path · missing-record sample · indexed or noindex · checked in e2e (no when the sample needs the database) · target query and intent · structured data types · app-link path (native only). The route registry is written from it; the query and intent columns are filled with the groundwork:seo skill.
- Data-made pages: the publish rule (the groundwork:seo skill's CONTENT.md, section `Publish rule for data-made pages`) and the URL registry (pattern · data source · count · which pass).
- Engines and measurement: engines per service language and verification, the sitemap plan, conversion events and where they are counted.
- AI crawlers: the answer to question 4 and the date of the next yearly re-check.

## Overlays and back
- With a UI. The overlays and finishing flows (signup, login, logout, payment, password reset) this work plans: name · page · what back does · whether `e2e/back.spec.ts` reaches it, or why not and its hand check. A kickoff spec with none planned says "none planned yet".
- With auth and a web UI: the sign-in e2e uses, test mode's or the route-free one an ADR chose (what it creates; that no other mode or environment has it) and the local database the e2e run starts; its rules are in the 'Auth — session · permission lifetime' section.
- With a webview shell: the web's home paths, where back leaves the app.
- The living list is `e2e/back.spec.ts` on the web and the table at the end of `DESIGN.md` 'Overlays and back'; the rules are in that section (groundwork's original: `templates/DESIGN.md.tmpl`, same section).

## Client versions
- A client that talks to a server: the client ids (one per app and platform: `web` · `ios` · `android`, a prefix for each extra app), what each build sends (store build number, code version), where the minimums live (a table, or a run-time config value with no DB), and that a person raises them through the Security fix steps of `docs/runbooks/release.md`.
- A client that talks to a server: the routes the version check skips (webhooks · cron · health · other server-to-server calls) and what it does not cover (with Supabase: Auth · Storage · Realtime); and the read path each own server answers without sign-in (`GET <api base>/client-version`): a row of the public path table (P3) and an exception of any sign-in wrapper.
- Native app: display version and build number rules, the minimum OS, OTA runtime version policy, API backward-compatibility period and version notation; with OTA off, a security fix raises only the store build minimum.
- With a webview shell, the bridge version and allowlist between the shell and the web.
