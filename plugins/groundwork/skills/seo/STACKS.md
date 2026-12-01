# Other stacks

For public sites not on Next.js (Next.js: NEXTJS.md). Framework facts were read from each framework's current docs at these versions: Expo (SOURCES: stack-version-expo, 2026-11-30), Expo Router (SOURCES: stack-version-expo-router, 2026-11-30), Vite (SOURCES: stack-version-vite, 2026-11-30), Astro (SOURCES: stack-version-astro, 2026-11-30), Nuxt (SOURCES: stack-version-nuxt, 2026-11-30), SvelteKit (SOURCES: stack-version-sveltekit, 2026-11-30), React Router (SOURCES: stack-version-react-router, 2026-11-30) and TanStack Start (SOURCES: stack-version-tanstack-start, 2026-11-30); after a major upgrade, re-read the framework's docs before relying on a line here (our advice). What a status, canonical or noindex should be is in PAGES.md and CRAWL.md.

## What every stack needs

Ask the render mode first: on a client-only single-page build the first two items fail by construction, so fix rendering before any other search advice (our advice).

1. Main content, title, description, canonical, Open Graph and `<a href>` links in the first HTML response (server, static or prerendered). Google renders JavaScript, but not every crawler does; Naver indexes the static HTML first and renders later, and recommends server-rendering the main areas.
2. Unknown URLs and missing records answer a real 404 from the server or host, never `index.html` with 200: Google may skip rendering non-200 pages. Only where the host cannot 404, the error view either redirects by JavaScript to a URL that answers 404 or adds a robots `noindex` by JavaScript; both are fallbacks.
3. Never ship `noindex` in the shell for JavaScript to remove: Google may skip rendering when it sees it.
4. Real paths through the History API, linked with `<a href>`; no `#/` or `#!` routes and no click-only links. Naver drops the fragment from URLs too.
5. One canonical, in the first HTML; JavaScript must not change it to another URL.
6. Redirect with HTTP status codes. Naver recommends HTTP redirects for pages and ignores HTML and JavaScript redirects on robots.txt.
7. robots.txt does not block script or CSS files.
8. The default render works with empty storage (Google's renderer clears local and session storage on each load) and feature-detects browser or bridge APIs with a fallback.
9. Script files carry a content hash in the file name, so Google's renderer does not run stale code.
10. Googlebot reads only the first 2 MB of the HTML and of each script or stylesheet (SOURCES: googlebot-html-size, 2026-11-30); report the size of each.
11. Non-production noindex comes from the response at run time (a server rendering per request, or a header rule on the non-production hostname at the host or edge) or from authentication. HTML or header files baked into one shared build cannot differ by environment, and a noindex added by JavaScript alone is not enough. The full rule: CRAWL.md.
12. Do not serve bot-only prerendered HTML (dynamic rendering): Google calls it a workaround, not a long-term solution.

Check without framework code:
- crawl.mjs reads only HTML; compare its links with the rendered page and report both counts, flagging links that exist only after JavaScript (CRAWL.md).
- With the project's Playwright: a context with `javaScriptEnabled: false` asserts each public route's unique title, description, one canonical and `<a href>` links in the first HTML; the `request` fixture with `maxRedirects: 0` asserts a 404 for a made-up path, the host redirects, `X-Robots-Tag` outside production, and the robots.txt and sitemap content types.
- One URL: `node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/no-such-page --max 1` shows the status a crawler gets.

## SPAs (Vite, React)

- Vite's default `appType: 'spa'` answers every URL with the same fallback: no per-route HTML, no 404. That is a build-mode problem, not a plugin setting.
- Vite's own SSR API is meant for framework authors. Move public pages to a framework layer (React Router framework mode, TanStack Start, SvelteKit, Astro, Nuxt) rather than a hand-written prerender script (our advice).
- TanStack Start's SPA mode ships a shell and its default rewrites send unknown URLs to it; prerender the public routes.
- Sites in Korean: Naver treats a single-page site as indexable but limited, so items 1-7 above are required, not optional; its sitemap rules are in KOREA.md (our advice).

## React Router and Remix

From React Router's framework-mode docs (the remix-run/react-router repository); the same rules hold for a Remix app on that mode.
- `ssr: false` with no `prerender` list renders only the root route into `index.html`, so every URL shares one title and head. Use `prerender` for public paths, or `ssr: true`.
- The docs' host rewrite sends unknown URLs to `index.html` with 200, which makes each one a soft 404. Keep catch-all rewrites to in-app prefixes and give everything else a real 404.
- A loader marks a missing record with `throw data("Not Found", { status: 404 })`; it becomes an HTTP 404 only with a runtime server (`ssr: true`), since a prerendered build has none.
- Route `meta` is replaced, not merged: a child that sets only a title drops the parent's description and canonical. Check title, description and canonical on every route; React 19's built-in `<title>` and `<meta>` elements are the recommended form.

## Astro

- Static HTML by default; a `404.astro` page builds to `404.html`, which most hosts serve for unknown paths.
- On-demand pages set `Astro.response.status = 404` for a missing record.
- The sitemap integration lists only static routes; public on-demand pages need their own sitemap endpoint.
- Static pages cannot carry a per-environment noindex: use a host header outside production (item 11).

## Nuxt

- `ssr: false`, or prerendering a client app, writes `index.html`, `200.html` and `404.html`. Serve `404.html` with a 404 status; it is an empty shell until the app boots unless the error page is prerendered.
- `routeRules` mixes modes per path: prerender or server-render public routes, run `/admin/**` client-only, and attach headers such as `X-Robots-Tag` to a path group. Route rules are build config, not a run-time switch.
- Prerendering with `crawlLinks` finds pages by links; list `/sitemap.xml` and `/robots.txt` in `prerender.routes`.

## SvelteKit

- Server rendering is on by default, and SvelteKit's docs say server-rendered content is indexed more reliably; keep `ssr` on for public routes.
- SPA mode (an `adapter-static` fallback page) answers every non-prerendered URL with the shell and harms search; prerender every public page and keep the fallback for in-app routes.
- A prerendered page is the same for every visitor, so its noindex outside production comes from a response header set in a `handle` hook or by the host.

## Expo web (`sitemap: false`)

- `web.output` is `single`, `static` or `server`. `single` has no statically indexable HTML and is the fallback when `web.output` is omitted; SDK 58 templates set `server` (SOURCES: expo-web-output, 2026-11-30). Treat `single` as not indexable.
- `static` writes one HTML file per route; on SDK 58 each route exports `generateMetadata` (title, description, canonical through `alternates`, robots), on SDK 57 and earlier the `<Head>` component fills the head. Tags that `<Head>` adds after hydration are not in the static HTML, and a custom `+html.tsx` must render `headNodes` and `bodyNodes`; audit the raw HTML.
- In `static` output a dynamic route needs `generateStaticParams` or it is not generated; whether an unknown URL gets `+not-found.html` with a 404 depends on the host, so test it.
- In `server` output unmatched routes answer 404 with the not-found screen; a dynamic route with a missing record answers 200 unless its loader throws `StatusError(404)` from `expo-server`.
- Expo Router injects a `/_sitemap` page that lists every route, in-app and admin screens included, and exports it to production. It is not an XML sitemap. Turn it off with `"sitemap": false` in the `expo-router` plugin config (SOURCES: expo-sitemap-route, 2026-11-30).
- Outside production: in `server` output `generateMetadata` runs per request, so it can return `robots` noindex from a run-time variable, and a loader can set `X-Robots-Tag` with `setResponseHeaders`. `static` output has no run-time hook; the host sets the header. Header settings in the plugin config are fixed at build.
- robots.txt and the sitemap: in `static` output, files in `public/`; in `server` output, API routes `robots.txt+api.ts` and `sitemap.xml+api.ts`. API routes on Expo Hosting get a permissive default CORS answer unless they handle `OPTIONS`; with a money or security baseline, handle it or serve both files statically.

## Static hosts and static export

- The host decides the status of an unknown path. Cloudflare's static assets, for example, answer with `index.html` and 200 in single-page-application mode, and with the nearest `404.html` and 404 in 404-page mode; pick the 404 mode whenever public pages are prerendered (SOURCES: cloudflare-assets-404, 2026-11-30).
- A catch-all rewrite `/* /index.html 200`, which many SPA guides suggest, serves `index.html` instead of a 404 for every URL. Limit it to in-app prefixes.
- A headers file shipped with the build (for example Cloudflare's `_headers`) is the same in every environment, and on Cloudflare it does not reach responses made by Worker code. Outside production, add the noindex header with a rule on the non-production hostname or a server in front.
- Next.js static export: NEXTJS.md, Static export.

## Webview shells

- Screens bundled inside the app have no search surface; they need no search work. A hosted web app loaded in the shell keeps its own public surface and follows this file and PAGES.md.
- In-app routes on the hosted app: a login wall answers 401 or redirects to sign-in, and `noindex` (header or meta) is the second layer. Never Disallow them in robots.txt: a blocked URL never shows its noindex. Keep them under one path prefix such as `/app/` (our advice).
- When the shell's host and the public host serve the same pages, pick one canonical host: redirect from the other (a strong signal) and set `rel="canonical"`; a sitemap entry is only a weak signal.
- A user-agent token the shell appends (react-native-webview's `applicationNameForUserAgent`) may switch layout only, such as hiding the web header. Main content and metadata stay the same for every visitor, or it reads as cloaking.
- The shell's navigation allow-list (`originWhitelist`, `onShouldStartLoadWithRequest`) holds exactly the public and in-app hosts the project owns; any other origin opens in the system browser.
- App links: each host serves its own association file over HTTPS with no redirect, so a bare-host-to-www redirect breaks the bare host; decide which paths open in the app before launch, because Apple's copy refreshes slowly (SOURCES: universal-links, 2026-11-30) (SOURCES: app-links, 2026-11-30). Details: ASO.md.
