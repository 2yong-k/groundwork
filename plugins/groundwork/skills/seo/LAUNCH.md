# Launch

Use before the first public deploy, right after it on the real production host, and when a new host, section or framework major goes live. A failed check after launch: INDEXING.md.

## The five questions

Every launch check and every later diagnosis answers five questions in this order; stop at the first "no" and fix it before going on:

1. **Responds.** Live on the final host with the property verified; DNS and TLS work; pages answer 200; robots.txt answers 200 (or 404), never 5xx; no firewall, CDN or bot protection refuses Googlebot, Bingbot or any target engine's crawler.
2. **Readable.** Body text and `<a href>` links are in the first HTML, the mobile page carries the same content, and no noindex arrives in a meta tag or an `X-Robots-Tag` header.
3. **Findable.** Each public page is linked from an indexed page and listed in a sitemap on the production host that each engine knows about.
4. **Worth indexing.** The page is distinct and useful, self-canonical, and the site has no manual action or security issue.
5. **Effective.** It earns impressions and clicks in each engine's performance report; allow weeks of data before judging.

Google's tools map onto them: Crawl Stats host status and URL Inspection for 1 and 2, the Sitemaps report and links for 3, Page indexing statuses for 4, the Performance report for 5. Meeting every technical requirement does not guarantee crawling, indexing or serving; say in the report that a pass means eligible, not shown.

Google Search works in three stages, crawling, indexing and serving results, and not every page passes each one (SOURCES: google-search-stages, 2026-12-01).

## Launch checklist

### Before the first public deploy

- **Engines.** Register Google and Bing for every public site, plus the local engine of each service language (P5's languages in a groundwork project, or the one language): Naver for Korean (KOREA.md); Baidu, Yandex, Seznam and the optional ones: LANGUAGE-ENGINES.md. Bing's index also serves Copilot (SOURCES: bing-sitemaps, 2026-11-30).
- **Google verification.** Create a Domain property, which covers every subdomain and protocol (SOURCES: gsc-property-types, 2026-11-30), verified by a DNS record, its only verification method (SOURCES: gsc-verification, 2026-11-30). Add a second method as a backup: a URL-prefix property verified by HTML file or meta tag. Never verify through the Google Analytics or Tag Manager methods: both need an outside script on the page, which a strict CSP and pages handling money or sign-in forbid (our advice). Leave the token in place for good: Google re-checks it and drops access after a grace period when it is gone (SOURCES: gsc-verification, 2026-11-30).
- **Bing verification.** Import the site from Search Console, or verify by DNS record, XML file or meta tag (SOURCES: bing-webmaster-tools, 2026-11-30).
- **Naver.** Registration is per host, by meta tag or HTML file; a firewall, a JavaScript or meta-refresh redirect, a frame or a damaged file makes it fail (SOURCES: naver-site-registration, 2026-11-30). Put the meta tag in the static head of the root layout (NEXTJS.md for Next.js). Daum and the rest of Naver: KOREA.md.
- **Other local engines.** Each one's meta tag goes in the static head of the root layout (in a groundwork project through `VERIFICATION_META`) or its file in `public/`; Google and Bing stay on DNS. Steps per engine: LANGUAGE-ENGINES.md.
- **Owners.** At least two verified owners in each tool, one of them a role or company account that outlives staff changes (our advice). Search Console messages go to owners and full users, so the alert address is a monitored shared mailbox with one of those roles (our advice). INDEXING.md "Owners and tokens" has the rest.
- **Non-production.** Decide at run time from the environment, never at build time (our advice):
  1. Default: behind authentication; nothing to crawl.
  2. If it must be public: every response, including robots.txt and the sitemap, carries `X-Robots-Tag: noindex`; robots.txt answers 200 and does not disallow Googlebot, Bingbot or any target engine's crawler; no sitemap points at production; no sitemap submission or IndexNow call is made from it.
  3. Never `Disallow: /` on a public non-production host: the crawler then never sees the noindex and the URL can still be listed.
  4. A host's own preview noindex does not cover a staging site on its own custom domain (SOURCES: host-preview-noindex, 2026-11-30).
  5. Refusing AI crawlers there too: named AI groups only, search crawlers left open (our advice). Tokens: AI-SEARCH.md.
- **Production** never sends noindex and never serves a disallow-all robots.txt.

### On the production host, right after the deploy

Crawl the real host (one URL alone: `--max 1`):

```text
node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/ --compare-ua --json launch-crawl.json
node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/guides/first-topic --max 1
```

Each failure is an `error`:

1. Every public page-type sample: 200, `text/html`, no noindex in meta or header, one absolute canonical to itself on the production origin. Status, title, canonical and robots agree across user agents (`--compare-ua`).
2. robots.txt on every host (apex, www, any subdomain: each needs its own file): 200, `text/plain`, no disallow-all for `*`, Googlebot, Bingbot or any target engine's crawler, and absolute `Sitemap:` lines. Google stops crawling on a 5xx robots.txt (SOURCES: robots-5xx, 2026-11-30) and Naver reads it as disallow-all (SOURCES: naver-robots, 2026-11-30). Rule details: CRAWL.md.
3. The sitemap index and every child: 200, valid XML, absolute URLs on the production host in the canonical form, only indexable canonical URLs, inside each engine's limits (SOURCES: sitemap-limits, 2026-11-30). Sitemap routes may be cached: open the index and one child on the live host and confirm the newest URLs are there.
4. A random unknown path and a missing record answer 404, not 200.
5. Internal links: no 404, no redirect loop. Google follows up to 10 hops (SOURCES: redirect-hops, 2026-11-30), but keep chains at 3 or fewer (our advice).
6. HTTPS: the certificate covers every host variant; HTTP redirects once to HTTPS; nothing redirects HTTPS to HTTP; no `http://` subresources; no HTTP URLs in sitemaps or hreflang. Add HSTS only after every subdomain serves HTTPS (our advice).
7. Decoded HTML of each sample well below Googlebot's fetch limit (SOURCES: googlebot-html-size, 2026-11-30).
8. Bot protection: a check from your own machine cannot see a CDN or WAF rule that blocks only Googlebot; confirm with URL Inspection's live test, Crawl Stats host status and verified bot hits in the logs. INDEXING.md "Logs and bot verification".
9. Sites with interstitials, redirects or history scripts: press Back on a landing page by hand; back-button hijacking is a spam violation (SOURCES: spam-policies, 2026-11-30).

### Submit sitemaps

- **Google:** submit in the Sitemaps report (owner) or through the API, and keep the `Sitemap:` line in robots.txt; submission is a hint, not a promise to fetch or index (SOURCES: google-sitemap-rules, 2026-11-30). The report lists only sitemaps submitted there or by API, so submit to see their status (SOURCES: gsc-sitemaps-report, 2026-12-01).
- The sitemap ping endpoint is retired: announced 2023-06-26 with a 6-month sunset, pings now return 404 (SOURCES: sitemap-ping-retired, 2026-11-30). Never add ping code to a deploy hook.
- **lastmod** is the last significant change (main text, structured data, links); Google uses it only when it is consistently and verifiably accurate (SOURCES: google-sitemap-rules, 2026-11-30). Never set it to the build or request time, and leave it out where you cannot tell (our advice).
- **Bing** reads lastmod as an important crawl-scheduling signal and may disregard it when it always equals the current date; regenerate sitemaps at least daily (SOURCES: bing-lastmod, 2026-11-30). Write lastmod as an ISO 8601 date and time (SOURCES: bing-sitemaps, 2026-11-30). Google and Bing ignore `priority` and `changefreq`: do not generate them (SOURCES: google-sitemap-rules, 2026-11-30) (SOURCES: bing-sitemaps, 2026-11-30). Bing fetches a submitted sitemap at once and rereads it at least daily (SOURCES: bing-sitemaps, 2026-11-30).
- **Naver:** submit in Search Advisor; each file under 10 MB and under 50,000 URLs (SOURCES: naver-sitemap, 2026-11-30).
- **Yandex:** the `Sitemap:` line or the Webmaster sitemap page; read within 2 weeks (SOURCES: yandex-sitemap-submit, 2026-12-01).
- **Seznam:** only the `Sitemap:` line, and a sitemap made by the server answers `application/xml` (SOURCES: seznam-sitemap, 2026-12-01).
- **Baidu:** each child file in its tool, since it does not process index files (SOURCES: baidu-sitemap-notices, 2026-12-01).
- **Coc Coc:** only the `Sitemap:` line (SOURCES: coccoc-submit, 2026-12-01). **Daum:** the sitemap index as a seed URL (KOREA.md).
- **Formats:** RSS, Atom and plain text are accepted, an HTML sitemap page is not; prefer XML, which carries lastmod (our advice). Image entries use only `image:loc`, up to 1,000 per page, and only for media not found in the page HTML. Video entries need thumbnail, title, description and a content or player location. News sitemaps: SHOPPING-AND-NEWS.md.

### IndexNow, where it helps

- Engines that take it: Bing, Yandex, Seznam, Naver, Yep, Internet Archive and Amazonbot; one submission is shared with all; Google is not one, so Google gets sitemaps and Search Console (SOURCES: indexnow-engines, 2026-11-30). Bing names IndexNow its primary way to submit URLs in real time (SOURCES: bing-url-submission, 2026-11-30).
- Use it when Bing, Naver, Yandex or Seznam matters and URLs are added, changed or removed faster than a daily sitemap reread catches; skip it on a small site that rarely changes (our advice).
- How: a key file `<key>.txt` (UTF-8, 8 to 128 letters, digits or dashes) at the host root; one GET per URL or a POST of `{host, key, urlList}` with up to 10,000 URLs; answers 200, 202, 400, 403, 422, 429 (SOURCES: indexnow-protocol, 2026-11-30). Send added, updated, redirected and deleted (404 or 410) URLs, and wait at least 5 minutes before resubmitting a URL (SOURCES: indexnow-faq, 2026-11-30). It is a hint, not a guarantee.
- Send it from the server in production only, never from a page script or a non-production host. It is an outbound call plus a key file: record it in the project's search-visibility ADR when there is one (our advice).

### URL Inspection on streamed pages

The live test fetches as Google-InspectionTool, which Next.js treats as an HTML-limited bot: on a dynamic page it gets metadata in `<head>` (and with Cache Components can get a 404) while Googlebot gets a 200 with metadata streamed into `<body>` (SOURCES: next-html-limited-bots, 2026-11-30). Next.js states Googlebot reads body-streamed metadata, so this is a diagnosis caveat, not a ranking defect. A passing live test does not prove Googlebot sees the same HTML: compare with `--compare-ua`, and fix as NEXTJS.md says. The live test also cannot predict which URL Google will pick as canonical (SOURCES: url-inspection-tool, 2026-11-30).

## First week

- **Request indexing** for the home page and a few key pages only, after the live test says the page is indexable; it needs an owner or full user and has a daily limit, and repeated requests do not speed anything up (SOURCES: url-inspection-tool, 2026-11-30). The sitemap carries the rest.
- **Expect** crawling to take a few days to a few weeks, with no guarantee; "Crawled" and "Discovered - currently not indexed" are common and not errors by themselves. A Naver crawl request takes one day to several weeks (SOURCES: naver-crawl-request, 2026-11-30), and content appears up to a week after Yeti's visit (SOURCES: naver-site-registration, 2026-11-30).
- **Read daily:** Search Console messages; Crawl Stats host status (root-level properties only) (SOURCES: gsc-crawl-stats, 2026-11-30); the robots.txt report (fetch status per host) and the Sitemaps report; Bing's Message Center.
- Run Bing Site Scan once; it is on demand, not a monitor.
- Re-run the crawl after every deploy that week, and do not judge indexing before day 14 (our advice).
- **Judge changes** after a few weeks: a change can show in hours or take several months, and not every change has a visible effect (SOURCES: google-seo-timing, 2026-12-01). Organic search costs no ad money but needs pages, upkeep and time (our advice).

## After launch

The engines alert only on some events. Search Console messages are reactive and go to owners and full users (SOURCES: gsc-permissions, 2026-11-30); manual actions and security issues appear in their reports and the message panel; Page indexing mails only after you start a validation (SOURCES: gsc-page-indexing, 2026-12-01). So the project runs its own checks. The table holds project defaults to change per site (our advice).

| Check | Cadence | Alert when |
|---|---|---|
| robots.txt on each host: status, type, body hash | hourly | not 200, not `text/plain`, or body changed |
| Home and one sample per page type: status, canonical host, noindex in meta and header, JSON-LD present, HTML size | daily and after each deploy | any noindex or off-origin canonical in production; a 5xx twice in a row |
| Sitemap index and children: status, URL count against the app's own count; by hand per child: last read, status, errors and warnings in the Sitemaps report (1,000 rows at most) (SOURCES: gsc-sitemaps-report, 2026-12-01) or the API fields `lastDownloaded`, `errors`, `warnings` (`contents[].indexed` is deprecated) (SOURCES: gsc-sitemaps-api, 2026-12-01); indexed outcome per child in Page indexing filtered by that sitemap, which also counts robots.txt-listed sitemaps (SOURCES: gsc-page-indexing, 2026-12-01) | daily | any non-200, zero URLs, or count down more than 10%; by hand, a child whose Status shows it could not be fetched or has errors, or not read for longer than that child usually goes |
| Page indexing, Manual actions, Security issues, Crawl Stats, robots.txt report (export a dated copy) | weekly | a new reason, indexed count down more than 20%, any manual action or security issue |
| Clicks and impressions per engine, finished days only | weekly | clicks down more than 30% against the same weeks before |

Why: a 5xx robots.txt stops Google's crawl for 12 hours, a wrong 404 lifts every Disallow, and Google caches robots.txt up to 24 hours (SOURCES: robots-5xx, 2026-11-30); persistent 5xx or 404 removes URLs, so one failure is a retry and two are an alert (our advice); report examples stop at 1,000 rows, hence the dated export; Search Console data settles in 2 to 3 days and is kept 16 months (SOURCES: gsc-retention, 2026-11-30); Naver's reports lag a week (SOURCES: naver-reports, 2026-11-30).

Any alert: INDEXING.md "Diagnosis flow". Conversions and analytics: MEASUREMENT.md. Re-run this checklist after a change of host, CDN or WAF rules, framework major or robots.txt (our advice).
