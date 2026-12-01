# Crawl audit

Crawl an origin the user names and runs or may test. Single pages: PAGES.md. Search Console and logs: INDEXING.md. Moves: MIGRATIONS.md.

## Running the crawler

- Run `node "${CLAUDE_SKILL_DIR}/crawl.mjs" <start-url> --json <file>` (Node 22+); add `--compare-ua` on Next.js or any site that may answer bots differently.
- Flags: `--max <n>` pages (500; 1 to 50000), `--delay <ms>` between requests (500; 0 to 60000), `--sitemap <url>` (same origin; default: robots.txt `Sitemap:` lines, else `/sitemap.xml`), `--json <file>`.
- Exit 0: it ran (findings are data). 2: bad input (unknown flag, value out of range, non-http(s) URL, credentials in a URL, `--sitemap` off origin) or no response from the origin (robots.txt or the start URL), or a crash (stack on stderr). 3: Node older than 22.
- `stopped:` says why it ended: `done`, `page-cap`, `robots-unreachable`, `start-blocked` (robots.txt disallows the start URL), `start-unreachable` (no response), `start-redirects-away` (names the target).
- It walks `<a href>` in raw HTML (no JavaScript) on the start URL's scheme, host and port only, recording other origins without fetching them; honours robots.txt for its token `groundwork-seo-crawl` (that group, else `*`); one request at a time, 10 s timeout, 4 MiB per page, 10 redirect hops, no cookies (pages behind a login are not crawled).
- Confirm the origin is the user's to test; keep the default delay on production (our advice).
- A crawl simulates link discovery, not what an engine indexed; compare with the webmaster tools (INDEXING.md).
- `--compare-ua` refetches each final URL as Googlebot smartphone (SOURCES: crawl-ua-googlebot-smartphone, 2026-12-01) and as the HTML-limited Google-InspectionTool agent (SOURCES: crawl-ua-html-limited, 2026-12-01) and compares status, title, canonical and robots. Bot protection may challenge a spoofed Googlebot: re-check a difference on the app's own origin (local production build or staging) first (our advice).
- Only `<a href>` with a resolvable URL is a link, not `<span onclick>`, `javascript:` URLs or router buttons; `#/` fragments are not pages. Every page that matters needs a link from another page; a sitemap does not replace it. Google sets no depth limit; report pages over 4 clicks deep as a heuristic (our advice).
- Rendered comparison: Google renders pages, yet server HTML is still recommended. Links that appear only after JavaScript are at risk, not a Google error: Naver may defer rendering, others do not render. With Playwright in the project, run a temporary spec like this with the project's test command against a local build, compare with the crawl JSON, then delete it (our advice):

```ts
import { test } from '@playwright/test'

test('rendered links', async ({ page }) => {
  for (const path of ['/', '/guides/example-topic']) {
    await page.goto(path)
    console.log(JSON.stringify(await page.evaluate(() => ({
      path: location.pathname,
      title: document.title,
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      links: [...new Set([...document.querySelectorAll('a[href]')].map((a) => (a as HTMLAnchorElement).href))],
    }))))
  }
})
```

## Reading the findings

Severities as in SKILL.md's report; raise a `warn` to `error` on a page type that should rank (such as `noindex` on a product page).

| Code | Sev. | Means | Fix |
|---|---|---|---|
| `robots-unreachable` | error | robots.txt gave 5xx, 429 or nothing; crawl stopped | Serve it like the home page |
| `fetch-failed` | error | No response in 10 s | Server, timeouts, firewall |
| `status-5xx` | error | Linked URL gives 5xx | Fix; lasting 5xx drops URLs |
| `status-4xx` | error | Linked URL gives 4xx | Fix link, restore, or redirect to an equivalent |
| `redirect-loop` | error | Redirect returns into its chain | Point to the final URL |
| `soft-404-site` | error | A random unknown path gives 200 | Unmatched paths answer 404 |
| `sitemap-too-big` | error | Over 50,000 URLs or 10 MiB in a file | Split under an index |
| `start-redirects-away` | error | Start URL redirects off origin (target named) | Crawl the target if it is the user's |
| `redirect-chain` | warn | Over 3 hops | Redirect and link to the final URL |
| `soft-404-hint` | warn | A 200 that reads as not found or empty | 404 or 410, equivalent redirect, or content |
| `noindex` | warn | Robots meta or header says noindex; several `X-Robots-Tag` lines arrive joined, so when `xRobotsTag` names another agent, read the raw response headers | Remove unless meant to stay out |
| `canonical-elsewhere` | warn | Canonical names another URL | Ranking pages are self canonical |
| `canonical-multiple` | warn | Several canonicals | One absolute canonical in `<head>` |
| `title-missing` | warn | No title | Add one (PAGES.md) |
| `title-duplicate` | warn | Title shared by URLs | Unique, or canonicalise |
| `description-missing` | warn | No meta description | Add one (PAGES.md) |
| `description-duplicate` | warn | Description shared by URLs | As for titles |
| `html-large` | warn | HTML of 1 MiB or more | Trim inline state; Googlebot reads 2 MB (SOURCES: googlebot-html-size, 2026-11-30) |
| `html-over-cap` | warn | Over 4 MiB, truncated | As above, urgently |
| `jsonld-error` | warn | JSON-LD does not parse | Fix it (PAGES.md) |
| `hash-route` | warn | `#/` or `#!` links | Path routes (MIGRATIONS.md) |
| `ua-differs` | warn | Bot agents got another status, title, canonical or robots | Metadata in the body |
| `sitemap-unreached` | warn | In the sitemap, not linked | Link it or drop it |
| `sitemap-redirect` | warn | Sitemap URL redirects | List the final URL |
| `sitemap-error` | warn | Sitemap URL fails | Fix or remove |
| `sitemap-noindex` | warn | Sitemap URL is noindex | Drop one of the two |
| `sitemap-canonical-elsewhere` | warn | Sitemap URL canonicalises elsewhere | List the canonical |
| `sitemap-unreadable` | warn | Sitemap not readable XML | Fix the file |
| `robots-large` | warn | robots.txt over 500 KiB | Shorten it |
| `robots-missing` | info | robots.txt 404: no restrictions | Add one with `Sitemap:` (our advice) |
| `robots-blocked` | info | Disallowed URLs skipped | Blocked is not unindexed |
| `redirect-offorigin` | info | Redirect off origin, not followed | Confirm intent |
| `internal-redirect` | info | Internal link to a redirect | Link the final URL |
| `canonical-missing` | info | No canonical | Self canonical on indexable pages |
| `metadata-in-body` | info | Metadata after `</head>` | Metadata in the body |
| `sitemap-missing` | info | Linked page not in the sitemap | Add indexable pages |
| `sitemap-offorigin` | info | Sitemap or URL off origin, not fetched | One host's URLs per sitemap |
| `page-cap` | info | Stopped at `--max` (orphans not judged); or more than 50 sitemap files, the rest unread | Raise `--max`; past 50 files `sitemap-missing` is skipped: run `--sitemap <file>` for each unread one |

## `--max 1` for one URL

`node "${CLAUDE_SKILL_DIR}/crawl.mjs" <url> --max 1 --json <file>` requests robots.txt and that URL only: no soft-404 probe, no sitemap. Read `status`, `chain`, `finalUrl`, `xRobotsTag`, `metaRobots`, `canonical`, `title`. Use it after a deploy (no noindex in production; several `X-Robots-Tag` lines arrive joined, so when `xRobotsTag` names another agent, read the raw response headers), on each host and slash variant (one hop to the canonical form) and for single redirects. A disallowed URL is not fetched (`robots-blocked`).

## Status codes, redirects and soft 404

- A 2xx makes a URL eligible, not indexed. 404 and 410 are equal for indexing (410 cuts crawling sooner); never robots-block removed URLs; known 404s cost no crawl budget.
- Soft 404: a 200 showing "not found", an empty page or an error (failed include or query, empty internal search, unloaded JavaScript); fix with 404 or 410, an equivalent redirect, or content. Redirecting removed URLs to the home page is a soft 404 too. Client-rendered errors often answer 200 (STACKS.md); missing records answer a real 404 where the framework can (NEXTJS.md).
- 5xx and 429 slow crawling of the host and URLs failing for days drop out; planned downtime: 503 with `Retry-After`, at most 1 to 2 days.
- 301, 308 and an instant meta refresh move the canonical to the target; 302, 303 and 307 keep the source; Google treats 308 as 301, 307 as 302; JavaScript redirects only as a last resort; a redirect is a strong canonical signal.
- Googlebot follows up to 10 hops, inspection tools none (SOURCES: redirect-hops, 2026-11-30); Google advises one hop, at most 3, fewer than 5 (SOURCES: site-move-guide, 2026-11-30); Naver at most 5, each crawlable, HTTP not JavaScript (SOURCES: naver-redirects, 2026-11-30). Keep chains at 3 or fewer and link to final URLs (our advice).
- `http` and `https`, `www` and bare, `/a` and `/a/` are different URLs and paths are case-sensitive: one form, the rest one 301 or 308 to it. Google prefers HTTPS as canonical unless the certificate is bad, non-image resources load over HTTP or it points back to HTTP; no HTTP URLs in sitemaps or hreflang.

## Metadata in the body

- Next.js streams metadata from a request-time `generateMetadata` into `<body>` for agents outside its HTML-limited list, such as plain Googlebot and this crawler; Google-InspectionTool, Bingbot, Yeti and facebookexternalhit get it in `<head>` (SOURCES: next-html-limited-bots, 2026-11-30).
- The crawler reads the tags anywhere and reports `metadata-in-body` (info); Next says Googlebot reads body metadata, so alone it is no ranking defect. Google honours a robots meta in `<body>` (SOURCES: robots-meta-tag, 2026-11-30) but counts a canonical only in `<head>`. For pages that must rank keep metadata in the first `<head>` (static or cached) or serve it blocking to all agents, per NEXTJS.md (our advice).
- Search Console's live test runs as Google-InspectionTool, so it sees `<head>` metadata and under Cache Components maybe another status than Googlebot: a passing live test proves nothing about Googlebot; use `--compare-ua`.
- Fix `ua-differs` on status, canonical or robots: answer all agents alike (our advice). Dynamic rendering for bots is a workaround Google no longer recommends.

## `robots.txt`

- One file at the root of each host, scheme and port. Google reads 500 KiB (SOURCES: robots-size, 2026-11-30) and caches it up to 24 hours.
- Google: 2xx parsed; 3xx followed at least five hops, then as 404; 4xx other than 429 means no restrictions (a robots.txt behind a login allows all); 5xx stops crawling 12 hours, then the last good copy serves up to 30 days, then no file if the site is up (SOURCES: robots-5xx, 2026-11-30).
- Naver: 3xx up to 5 hops then allow all; 4xx allow all; 5xx disallow all (an earlier copy may serve briefly) (SOURCES: naver-robots, 2026-11-30). One outage can stop Naver; this crawler stops too. Serve robots.txt static, as available as the home page (our advice).
- Google reads only `user-agent`, `allow`, `disallow`, `sitemap`; paths are case-sensitive. Only the most specific group applies: a `User-agent: Googlebot` group drops all `*` rules for Googlebot. Longest match wins, a tie goes to allow; `*` and `$` work. `Sitemap:` is absolute and outside groups. Never disallow CSS, JavaScript or API paths pages need.
- robots.txt controls crawling, not indexing: a disallowed URL can be indexed bare when linked; noindex in robots.txt is unsupported and a disallowed page's noindex is never seen, so a page being removed stays crawlable until it drops. Never ship noindex for JavaScript to remove. Private areas need authentication.

Index control by goal, one rule for every audit (our advice):

1. URL not needed: do not create it; removed: 404 or 410.
2. Duplicate of a ranking page: redirect or canonical to it.
3. Needed by users, not search (internal search, accounts, low-value generated pages): noindex on a crawlable URL; private data needs authentication.
4. Crawl load on a very large site from valueless URL spaces (sorts, filters, calendars): `Disallow` the pattern; blocked URLs may still list bare.
5. Never noindex and `Disallow` on one URL.
6. Under about 10,000 URLs, use 1 to 3 only.

Non-production hosts, decided at run time from the environment, never at build time (our advice):

- Default: behind authentication.
- If public: `X-Robots-Tag: noindex` on every response, robots.txt and sitemap included; robots.txt answers 200 without blocking Googlebot, Bingbot or any target engine's crawler; no sitemap pointing at production; no submissions; never `Disallow: /`.
- Refusing AI crawlers there: named AI groups only (AI-SEARCH.md).
- Production never sends noindex or a disallow-all robots.txt: check with `--max 1` after each deploy.
- A host's preview noindex does not cover staging on a custom domain (SOURCES: host-preview-noindex, 2026-11-30).

## Faceted navigation and pagination

- Filters make endless URLs. Not for the index, crawl load matters: disallow the pattern (such as `disallow: /*?*color=`), keep the unfiltered list and items crawlable; canonical to the unfiltered page and `nofollow` work less well. Filtered pages meant to rank: `&` separator, fixed filter order, 404 for empty combinations.
- Traps: additive filters, sorts, session and referral parameters, endless calendars, parent-relative links (`../x`); use root-relative links. Sign: `page-cap` full of parameter URLs (our advice).
- noindex saves no crawl; robots.txt does not deindex: ask each URL group's goal first.
- Pagination: Google ignores `rel=prev` and `rel=next`; each page has its own `<a href>`-linked URL (`?page=2`) and own canonical, not page 1's; no `#` page numbers. Load-more and infinite scroll need each chunk at a linked persistent URL set through the History API.

## Sitemap diff

The crawler reads sitemaps and indexes (gzip too, 50 files at most) and reports the `sitemap-*` codes.

- List only indexable canonical URLs: 200, not noindex, self canonical. Search Console's Sitemaps report flags blocked, redirecting and erroring URLs; noindex shows in Page indexing (SOURCES: gsc-page-indexing, 2026-12-01).
- Per file: Google 50,000 URLs or 50 MB uncompressed (SOURCES: sitemap-limits, 2026-11-30); Bing 50,000 URLs, 50,000 sitemaps per index (SOURCES: bing-sitemap-limits, 2026-11-30); Naver rejects 10 MB or more, 50,000 or more URLs, or URLs off the verified site (SOURCES: naver-sitemap, 2026-11-30).
- An index lists sitemaps only, with children under its directory. Split by content type or stable key, well under the limits; 1,000 per file is a choice, not a rule (our advice). An unknown or empty shard answers 404, never an empty 200 (our advice); see NEXTJS.md.
- URLs absolute, UTF-8, escaped, on the sitemap's site and under its directory unless submitted in Search Console: serve it from the root. Percent-encode non-ASCII in links, sitemaps and canonicals alike (our advice).
- `lastmod` is the content's last change; Bing distrusts values always equal to now (SOURCES: bing-lastmod, 2026-11-30); Google and Bing ignore `priority` and `changefreq`. Submit in webmaster tools and by `Sitemap:` (LAUNCH.md); Google's ping is retired (SOURCES: sitemap-ping-retired, 2026-11-30).
- HTML discovery rate per page type, from the crawl JSON alone: of that type's `pages` with `inSitemap` true, the share whose `depth` is not null (sitemap URLs robots.txt blocks are not in `pages`, so they drop out), compared with the last crawl's JSON; a fall means key pages only the sitemap finds. It needs a crawl that did not stop at `--max` (our advice).

## Canonical and hreflang methods

- "Pick one method" is a convenience, never a failing check alone: flag methods that disagree (header against element, sitemap against canonical, different hreflang sets) and non-reciprocal hreflang pairs, not methods that agree. Emit one hreflang method (our advice).
- Redirects and `rel=canonical` are strong, sitemap listing weak; they stack; a canonical is a hint, not noindex. The element: absolute, in `<head>`, self-referential on the canonical page, no fragment; internal links use the canonical form.
- Never pick a canonical with robots.txt, noindex or the removal tool; a JavaScript canonical equals the HTML one. Flag canonicals to noindex, redirecting or blocked URLs (our advice). Google picking another canonical: INDEXING.md.
- hreflang: each page lists itself and all alternates as absolute URLs; reciprocal or ignored; `x-default`; ISO 639-1 language with optional ISO 3166-1 region (`es-419` invalid, `zh-Hant` fine); each alternate self canonical; Google ignores `<html lang>`. Sitemap `xhtml:link` alternates list every version including the URL itself. From the crawl JSON check reciprocity and that each target is 200, indexable, self canonical (our advice).

## International audit

Beyond the locale paths a project chose:

- Language in the URL, one per URL, not a cookie or parameter. Layouts: country domain, subdomain, subdirectory; changing later is a site move. Generic codes such as .io, .co, .ai give no country signal (SOURCES: google-multi-regional, 2026-11-30).
- No automatic language redirect by IP, `Accept-Language` or cookie: Googlebot crawls mostly from the US without `Accept-Language` (SOURCES: google-multi-regional, 2026-11-30). Adaptive pages may lose variants: use locale URLs with hreflang. At most a 302 or 307 from unprefixed `/` with `Vary: Accept-Language` and `Cache-Control: private, no-store`, or better `/` as a 200 `x-default` page; robots.txt and sitemap never redirect (our advice).
- One language per page; Google reads visible text. Set `<html lang>` for accessibility. The selector is plain `<a href>` to the equivalent page. `x-default` may be a selector; alternates may sit on other domains; partial coverage is fine.
- Same-language regional copies: a preferred version with canonical and hreflang; Bing asks for real localisation, not near-copies. Add a region only when price, currency, shipping, law or terms differ (our advice).
- A geo-block covering the US keeps most of the site out: gate only transaction routes (our advice).
- Search Console has no country targeting (SOURCES: gsc-intl-targeting, 2026-11-30): use locale URLs, hreflang and on-page language, currency, address. Add a URL-prefix property per locale prefix at launch: history starts at verification (our advice).
- Several hosts: a robots.txt and sitemap each. Naver registers per host (SOURCES: naver-site-registration, 2026-11-30), one host's URLs per sitemap (SOURCES: naver-sitemap, 2026-11-30): KOREA.md. Yandex reads hreflang in markup, not in sitemaps (SOURCES: yandex-locale-pages, 2026-11-30).

## Crawl budget

Only for very large or fast-changing sites: about 1 million pages changing weekly, 10,000 daily, or many "Discovered - currently not indexed" URLs, per host (SOURCES: crawl-budget, 2026-11-30); below about 10,000 URLs add no robots.txt rules for it (our advice).

- Levers: consolidate duplicates, disallow valueless URL spaces, 404 or 410 removed pages, fix soft 404s, true `lastmod`, no chains, a fast server, 304 support; crawl rate is not a ranking factor.
- Crawl Stats exists only for root-level properties (SOURCES: gsc-crawl-stats, 2026-11-30); read it with logs (INDEXING.md).
- No crawl-rate setting exists; to slow Googlebot briefly answer 500, 503 or 429, at most 1 to 2 days (SOURCES: crawl-rate-tool-retired, 2026-11-30).
