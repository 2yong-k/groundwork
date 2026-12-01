# Next.js

For Next.js 16.x App Router projects. Checked against 16.4.6 (SOURCES: next-version, 2026-11-30). After any Next.js upgrade, re-read the docs page behind each cited row and the installed `next/dist/shared/lib/router/utils/html-bots.js`, then run the project's test command before relying on a line here (our advice). What a status, canonical or noindex should be is in PAGES.md and CRAWL.md; this file says how to get it out of Next.js. Other stacks: STACKS.md.

## Metadata API

- A segment exports either a static `metadata` object or `generateMetadata`, never both; both work only in Server Components. Use the static object when nothing depends on the request. `params` and `searchParams` are Promises: await them.
- `fetch` is memoized between the page and `generateMetadata`; a database or ORM read is not, so wrap it in React `cache()`.
- `metadataBase` is the production origin as a constant in code, never a deploy-time value: prerendered pages freeze it at build, so one build promoted to staging and production carries one origin in canonical, Open Graph, JSON-LD and sitemap URLs. The docs call a relative URL without `metadataBase` a build error, but 16.4.6 built it and emitted a relative canonical; flag any relative canonical. Under Cache Components a `metadataBase` returned from a cached `generateMetadata` must be a string, not a `URL`.
- Merging is shallow. A page that sets `openGraph`, `twitter`, `robots` or `alternates` replaces the parent's whole object; a page that sets only `alternates.languages` loses the layout's canonical. Build every page's metadata through one helper that returns full `alternates` and `openGraph` objects (our advice).
- Never put a canonical in a shared layout: every child without its own `alternates` inherits it and points at the home page. Every indexable page sets its own.
- `title.template` applies to child segments only, needs `title.default`, and `title.absolute` skips it; a home page in the template's own segment gets no suffix.
- `alternates.languages` renders hreflang links; the key `x-default` works on 16.4.6 though the docs do not show it. Next.js does not add the page's own entry: each language version lists itself and every other.
- A 404 can carry two robots metas (the layout's `index, follow` and Next's `noindex`); the stricter one wins. Check that `noindex` is present, not that there is one robots tag.
- `verification.google` renders `google-site-verification`; other engines go through `verification.other`, for example `naver-site-verification`. Put them in the root layout's static `metadata`: Naver ignores a tag in `<body>` and runs no JavaScript, and a home page with request-time `generateMetadata` streams the tag after `</head>`.
- Do not set `keywords`: Google does not use the meta keywords tag.
- Next.js always emits `charset` and `viewport`; set viewport through the `viewport` export, not inside `metadata`, and never copy the docs example with `userScalable: false` or `maximumScale: 1` (it blocks zoom).
- Open Graph and X image URLs must be absolute. Set `twitter.card: "summary_large_image"` yourself: without a `twitter` object Next.js emits `summary` and copies `og:title`. An `openGraph.images` value, even `[]`, overrides an `opengraph-image` file, and an oversized image file fails the build. Generated images are built once unless they read request data, so a changed record needs revalidation. Card fields: PAGES.md.

## File conventions

- `robots.ts` and `sitemap.ts` are Route Handlers cached by default, so an environment value read there is frozen into the build. To read it at run time make the handler async and `await connection()`; the build then lists it as dynamic. robots.txt should not need to vary: the noindex comes from the proxy header (Run-time noindex).
- Reserved names: `robots`, `sitemap`, `opengraph-image`, `twitter-image`, `icon`, `apple-icon`, `manifest`, `favicon.ico`; one static or dynamic variant per path. `app/sitemap.xml/route.ts` serves `/sitemap.xml`; never keep it and `app/sitemap.ts` together. A slug generator rejects `sitemap`, `robots`, `opengraph-image`, `icon` and `manifest` (our advice).
- Per-record share image: `opengraph-image.tsx` (and `twitter-image.tsx`) in the dynamic segment returns an `ImageResponse` from `next/og` and exports `alt`, `size`, `contentType`; await `params`. It renders 1200x630 by default, flexbox only (no grid), with a 500 KB bundle including fonts in ttf, otf or woff (SOURCES: next-imageresponse, 2026-12-01). Korean or other CJK text needs a font with those glyphs, read once at module scope; keep a subset font file in the repo small enough that the bundle stays under the cap, with no outside fetch (our advice). Static image files are capped at 8 MB (opengraph) and 5 MB (twitter); the build fails above (SOURCES: next-og-image-limits, 2026-12-01).
- A plain `app/guides/sitemap.ts` beside `app/guides/[topic]/page.tsx` does not clash. With `generateSitemaps` beside `app/guides/[area]/[topic]/page.tsx`, paths under `/guides/sitemap/` answer 404, so the area slug `sitemap` is lost.
- Request order: `next.config` headers, redirects, proxy, beforeFiles rewrites, filesystem routes (metadata files, `app/` pages), afterFiles rewrites, dynamic routes (SOURCES: next-proxy, 2026-11-30).
- The root `app/not-found` answers every unmatched URL; keep it a Server Component. `global-not-found` is experimental. Next.js adds `noindex` to every 404.
- `app/icon` accepts SVG, but Google takes no SVG favicon; also ship `favicon.ico` or a PNG (SOURCES: favicon-rules, 2026-11-30).

## Status codes and streaming

Missing records answer a real 404 where the framework can:
1. Without Cache Components, run the existence check before any `<Suspense>` or `loading.js` has started streaming: at the top of the page or in `generateMetadata` (after `await connection()` when the data is request-time). Inside a Suspense child, or under a `loading.js`, the status stays 200.
2. With Cache Components on, a request-time check inside the page cannot change the 200. Do a cheap existence check in `proxy` and return a 404 response (or rewrite to a not-found route), without fetching full content.
3. Where a 200 cannot be avoided, Next.js injects `<meta name="robots" content="noindex">`. Accept it only as the fallback: crawlers may label it a soft 404, and the noindex keeps it out of results.

- Missing means `notFound()` in both the page and `generateMetadata`; `robots: { index: false }` is not a missing-record answer.
- Measured on 16.4.6 with Cache Components: a prerendered path's miss gave 200 then 404 once cached; a request-time miss gave 200 to Googlebot and 404 to Google-InspectionTool and Yeti.
- Test one known-missing URL per page type: pass on 404, or on 200 with a `noindex` robots meta; fail a 200 without it. Do not demand 404 only for framework-rendered misses, nor noindex only where a proxy 404 is expected (our advice).
- `dynamicParams = false` makes params outside `generateStaticParams` 404, only without Cache Components. With Cache Components `generateStaticParams` must return at least one entry; `dynamic`, `dynamicParams`, `revalidate` and `fetchCache` are gone; `generateMetadata` reading request data on a prerenderable page fails the build unless the data is cached or marked deferred.
- A 404 for a prerendered path was served with `s-maxage=31536000`. After a record is created at a URL that was requested while missing, revalidate that path and purge any cache in front (our advice).
- Redirects: decide them before render. `redirects()` with `permanent: true` sends 308 (plus a `Refresh` header), `false` sends 307; Google treats 308 as 301 and 307 as 302. `redirect()` sends 307, `permanentRedirect()` 308, but inside a stream `redirect()` becomes a client-side meta tag.
- Trailing slash: by default `/about/` 308s to `/about`; `trailingSlash: true` inverts it, except for files with extensions and `.well-known/`. With it on, a redirect written without the slash measured three hops; write redirect sources and destinations in the project's slash style (our advice). Canonicals get the slash from `metadataBase`; sitemap URLs are emitted as written.

## Cache Components

- New `create-next-app` projects have `cacheComponents` on since 16.4; it is still opt-in for existing apps and becomes the default in Next.js 17 (SOURCES: next-cache-components-default, 2026-11-30). Read `next.config` before advising; with it on, also set `partialPrefetching: true` (the build warns otherwise).
- On Next.js a nonce CSP means `cacheComponents` off (its prerendered shell gets no nonce, so Next's scripts are blocked); only for the signed-in routes and every route with a money action, which proxy picks by path and which must render per request (a page that reads no cookies or headers awaits `connection()`), it sets the nonce CSP on the response (and on the request, so Next nonces its scripts); every other public page type stays prerendered (SOURCES: next-nonce-csp, 2026-11-30). Measured: with it on, a nonce policy blocked Next's own scripts (7 to 8 violations, no hydration); with it off, every framework script carried the nonce. The experimental SRI mode keeps static output under a strict CSP; do not make an experimental mode the default (our advice).
- Caching: `use cache` with a `cacheLife` profile caches a function's result; entries live in memory per instance by default and may re-run on every request on serverless hosts. Pick refresh times per page type, and never put per-user or money data in a shared cache (our advice). Freshness under Cache Components is `cacheTag` with `revalidateTag` or `updateTag`.

## Output by user agent

- On a prerendered page metadata is in the first `<head>`. On a dynamic page `generateMetadata` output is streamed into `<body>` for browsers and JavaScript-running bots, and sent in `<head>` to HTML-limited bots (SOURCES: next-html-limited-bots, 2026-11-30). Next.js treats `Googlebot` as a JavaScript-running bot.
- The default HTML-limited list (a regex in `html-bots.js`; the docs page names only a few) includes Yeti, `facebookexternalhit` (Kakao's scraper sends it), Google-InspectionTool and other `-Google` crawlers, Bingbot, Twitterbot, Slackbot, LinkedInBot, Discordbot, WhatsApp, applebot, DuckDuckBot, Slurp, baiduspider, yandex and sogou. Not in it: plain `Googlebot`, `Googlebot-Image`, `Googlebot-News`, `GoogleOther`, GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot (SOURCES: next-html-limited-bots, 2026-11-30).
- Setting `htmlLimitedBots` replaces the default list; a narrow regex drops Yeti and the share bots.
- A passing Search Console live test does not prove Googlebot sees the same HTML; the caveat is in LAUNCH.md, URL Inspection on streamed pages. For dynamic pages whose canonical or robots matter, either set `htmlLimitedBots: /.*/` (every client waits for metadata; Next.js warns of longer responses) or keep metadata static or cached so it lands in the shell (our advice).
- Check key page types with three user agents, a browser, Googlebot smartphone and an HTML-limited one, and compare status, canonical and robots (our advice). A crawl with crawl.mjs reads metas wherever they sit: CRAWL.md.

## Run-time noindex

- Non-production noindex cannot come from build-time config in a shared build: prerendered HTML, `robots.ts` and `sitemap.ts` (cached), `next.config` `headers()` and `redirects()` (measured frozen at build) and every `NEXT_PUBLIC_` value are fixed when `next build` runs.
- Set `X-Robots-Tag: noindex` in `proxy.ts` from a run-time variable. Measured: one build started as staging carried the header on pages, 404s, `/robots.txt` and `/sitemap.xml`; started as production it carried none. A `generateMetadata` that awaits `connection()` and returns `robots: { index: false }` also works but makes the page dynamic. Never pair the header with `Disallow: /` on that host; the full non-production rule is in CRAWL.md.
- Decide indexability with a function that is true only for exactly `production`; unset, empty, `Production` and `prod` keep noindex. Unit-test that table (our advice).
- `middleware.ts` is now `proxy.ts` with an exported `proxy` function; it runs on Node.js and takes no `runtime` export (SOURCES: next-proxy, 2026-11-30). `matcher` values are constants read at build. Next's example matcher excludes `robots.txt` and `sitemap.xml`: keep both in, along with 404s and `.well-known`, and exclude `_next/static`, `_next/image` and prefetches; `_next/data` always runs through proxy.
- One `proxy.ts` does every job; in a groundwork project that means three modules (our advice):
  - search (P10): the noindex header on every response it reaches, outside production;
  - money front end (P9): the nonce CSP on the response of the signed-in routes and every route with a money action only, picked by path; it replaces a `next.config` `headers()` CSP, so each answered one `Content-Security-Policy` header on `next start` (measured); every other public page type carries no nonce and stays prerendered;
  - languages (P5): locale redirects never on robots.txt, sitemaps, `.well-known` or `_next`.

## Sitemaps

- `generateSitemaps` serves `/.../sitemap/[id].xml`, and since 16.0 `id` is a `Promise<string>`: use `Number(await props.id)`.
- An id that `generateSitemaps` did not return already answers 404 (tested on 16.4.6, with and without Cache Components; the docs do not say). A guard returning `[]` for a bad id is dead code: drop it. For an id in range with no rows, call `notFound()` in the sitemap function; it answered 404 in the same test (SOURCES: next-sitemap-shards, 2026-11-30). Never answer a shard with an empty 200 (our advice).
- Next.js builds no sitemap index. Write `app/sitemap.xml/route.ts` listing the shard URLs from the same function that feeds `generateSitemaps`; a plain `route.ts` GET is dynamic by default, so set its caching on purpose. Keep shards within the engines' per-file limits (SOURCES: sitemap-limits, 2026-11-30); 1,000 URLs per file is a fine operating choice (our advice).
- `lastModified` is the record's real update time. `new Date()` gives the build time without Cache Components and the request time with it; both are wrong. Emit `url`, `lastModified` and `alternates` (and `images` or `videos` when real); Google ignores `priority` and `changeFrequency`. Absolute URLs on the production origin, in the slash style.

## JSON-LD and CSP

- Use a native script tag, not `next/script`:

```ts
<script type="application/ld+json"
  dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
```

- Check that each block parses with `JSON.parse` and its raw text holds no `<`.
- It needs no nonce, hash, CSP exception or `'unsafe-inline'`: it is a data block, not run. Measured in Chromium under a proxy nonce CSP: no violation, JSON read back intact.
- Absolute URLs in JSON-LD (`url`, `@id`, `image`) come from the production-origin constant, since built pages freeze them.
- `next/script` adds external tags (default `afterInteractive`). Search work adds no analytics, tag manager or widget script.

## Images and fonts

- `next/image`: `alt` is required (`""` when decorative); `width` and `height` reserve space; images load lazily by default. Since 16 `priority` is deprecated: use `preload` for one clear LCP image, not together with `loading` or `fetchPriority`; otherwise `loading="eager"` or `fetchPriority="high"` (SOURCES: next-image-preload, 2026-11-30). Set `sizes` on responsive or `fill` images, or the browser assumes full viewport width.
- 16 defaults: `images.qualities` is `[75]`, `minimumCacheTTL` 4 hours, local sources with query strings need `images.localPatterns`.
- Keep reading pages Server Components and ship client JavaScript only where there is interaction (our advice). One HTML for every device, layout by CSS; `next/link` renders an `<a href>`.
- `next/font` self-hosts: Google fonts are fetched at build, the browser never calls Google, so it fits `font-src 'self'`. `display: 'swap'` and `adjustFontFallback` (cuts layout shift) are defaults; set `subsets` when `preload` is on or Next.js warns.
- `useReportWebVitals` sends in-page metrics to your own endpoint (keep the callback stable); it does not replace field data, and stays off money pages (MEASUREMENT.md).

## Static export

- With `output: 'export'`, `robots.ts` and `sitemap.ts` need the route segment constant `dynamic` exported as `'force-static'` or the build fails.
- `headers`, `redirects`, rewrites and proxy are not applied (the build warns), and ISR and default image optimization are unsupported. Run-time noindex, 404 status and host redirects then belong to the host or CDN: STACKS.md, Static hosts and static export.
- A nonce CSP needs per-request rendering, so a static export cannot carry one.
