# Site moves

For a new domain, HTTPS, merged hosts, changed URLs, a new platform, host or CDN. Crawl checks: CRAWL.md; new properties: LAUNCH.md.

## Before the move

- Name the kind: URLs change (domain, HTTPS, merged hosts, paths), or every URL stays (new host or CDN: no redirects, no Change of Address). Google has a guide for each.
- One change at a time, not domain, platform and redesign together; at a low-traffic time if seasonal. Keep content and URL structure where possible: signals pass more directly. Small and medium sites move at once; large ones may go by section.
- Do not mass-rename URLs that already earn traffic; when renaming, check the redirect map, the new sitemap and internal links together (our advice). Put a stable id in slugs (`/guides/[topic]-123`) so a renamed title changes only the slug, and redirect a stale slug with the right id to the current one (our advice).
- Inventory old URLs from sitemaps, server logs, analytics or server events, Search Console's links and Performance reports and the CMS, with image, video, JavaScript and CSS URLs. List every hostname the old site answered on: a builder's default hostname can stay in results. Leaving WordPress loses its redirect of `?p=`, `?page_id=` and `?attachment_id=` URLs: map those by query string. Hosted builders limit redirects: read the old platform's redirect docs before choosing the plan (our advice).
- Export Search Console history before it ages out: Performance keeps 16 months; the Search Analytics API and bulk export keep more (SOURCES: gsc-retention, 2026-11-30).
- The map: a wildcard rule only for a domain change with identical paths, else an explicit old-to-new list kept as data. A large map belongs in a run-time lookup, not build config (NEXTJS.md, STACKS.md) (our advice).
- Verify old and new sites and every variant (`www` and bare, HTTP and HTTPS) in Search Console, and keep verification working through the move.
- New site: self canonicals, hreflang and internal links on new URLs, a sitemap of new URLs only, the old host gone from Open Graph and structured data; list external sites linking to old URLs. Content dropped on purpose answers 404 or 410, not a redirect; a missing robots.txt answers 404, not a page.
- Keep the new site out until launch (login or run-time noindex) and list each block to remove.
- A bought or reused domain: check it for manual actions and leftover URL removals from the previous owner; re-upload any disavow file under the new property (SOURCES: disavow-tool, 2026-11-30).

## Redirect map test

Each old URL must pass four rules:

1. One hop straight to its final URL. If a chain cannot be avoided, at most 3 and fewer than 5 (SOURCES: site-move-guide, 2026-11-30); Naver recommends at most 5 in a row (SOURCES: naver-redirects, 2026-11-30).
2. The equivalent page, not the home page: many old URLs sent to one unrelated page may be treated as soft 404s. Several old pages merged into one may all point to it.
3. The final URL answers 200, is not blocked by robots.txt, is not noindex and is self canonical, and every URL in a chain is crawlable. Search Console's Page indexing report shows "Redirect error" for long chains, loops and bad URLs (SOURCES: gsc-page-indexing, 2026-12-01).
4. 301 or 308. 302, 303 and 307 are temporary and do not move the canonical. JavaScript redirects are a last resort, and Naver asks for HTTP redirects.

Test in bulk, not by hand: URL Inspection does not follow redirects (SOURCES: redirect-hops, 2026-11-30) and Change of Address only spot-checks a few pages (SOURCES: change-of-address, 2026-11-30). Add a spec like this to the project, fed by the map file, and run it with the project's test command against the rehearsal host before the move and against production right after (our advice):

```ts
import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

// redirect-map.json: [{ "from": "https://old.example.com/a", "to": "https://example.com/guides/a" }]
const MAP: { from: string; to: string }[] = JSON.parse(readFileSync('e2e/redirect-map.json', 'utf8'))

test('each old URL makes one permanent hop to a live page', async ({ request }) => {
  for (const { from, to } of MAP) {
    const hop = await request.get(from, { maxRedirects: 0 })
    expect([301, 308], from).toContain(hop.status())
    expect(new URL(hop.headers()['location'] ?? '', from).href, from).toBe(to)
    const end = await request.get(to, { maxRedirects: 0 })
    expect(end.status(), to).toBe(200)
    expect(end.headers()['x-robots-tag'] ?? '', to).not.toContain('noindex')
    const html = await end.text()
    expect(html, to).not.toMatch(/<meta[^>]+name="robots"[^>]+noindex/i)
    expect(html.match(/<link[^>]+rel="canonical"[^>]*>/i)?.[0] ?? '', to).toContain(`href="${to}"`)
  }
})
```

Spot check with `node "${CLAUDE_SKILL_DIR}/crawl.mjs" <old-url> --max 1 --json <file>`: a same-origin chain is in `chain`; a redirect to another origin ends with `start-redirects-away` naming the target, which then gets its own run. After launch a crawl of the new origin shows no `internal-redirect` or `redirect-chain`.

## Move day

- Remove the new site's pre-launch noindex or login; confirm production sends no noindex and robots.txt blocks no search crawler (`--max 1` on the home page and robots.txt). Google lists leftover blocks first among move problems.
- Turn the redirects on; run the redirect map test on production.
- Keep the old host's robots.txt open and its server up until the move is done: crawlers must fetch old URLs to see the redirects. Naver says this in writing (SOURCES: naver-site-move, 2026-11-30). If the old robots.txt redirects, keep it to one hop (our advice); Google follows at least five, then treats it as a 404 (SOURCES: robots-5xx, 2026-11-30).
- Submit the new sitemap; keep the old-URL sitemap submitted for monitoring, where redirect warnings are expected. Update internal, social profile and ad links the same day.
- Expect heavier crawling of the new host; check capacity. Search Console has no crawl-rate setting any more (SOURCES: crawl-rate-tool-retired, 2026-11-30).
- Host or CDN only: test on a temporary hostname with noindex, check that firewall or bot protection lets Googlebot through, lower the DNS TTL to a few hours at least a week ahead, keep verification working, remove temporary blocks, switch DNS, watch logs on both servers, and shut the old host only when its traffic is zero.
- When staging and production share one build, flip noindex through the run-time environment value, not a rebuild (our advice).

## Per engine

### Google

- Change of Address only moves a domain or subdomain to another (or to a path on another domain); not HTTPS, `www`, path or host changes. It needs the old home page and canonical pages redirected, owner rights on both properties in one account, and a host-level property; one request per verified old variant, subdomains separately. For 180 days Google favours the new site and forwards signals, and the move can be cancelled; then the old site counts as unrelated (SOURCES: change-of-address, 2026-11-30).
- Do not chain moves (A to B, then soon B to C); move several old sites into one, one at a time.
- Rankings fluctuate during a move; medium sites take a few weeks or more for new URLs to replace old ones, larger sites longer; permanent redirects do not lose PageRank (SOURCES: site-move-guide, 2026-11-30).

### Bing

- Bing Webmaster Tools has no site move tool now; a Bing support reply quoted on Microsoft's forum points to server-side 301s and says a 301 does not pass all of an old URL's value (SOURCES: bing-site-move, 2026-11-30).
- Submit the changed URLs through IndexNow: redirected URLs and URLs now answering 404 or 410 may be submitted, and submitting every URL after a migration is acceptable (SOURCES: indexnow-faq, 2026-11-30). A sitemap stays the main long-term discovery path.

### Naver (a service in Korean)

- No domain-change tool. Set up the new site and point the domain (at least 2 to 3 days to be recognised), allow all in its robots.txt, 301 old URLs one to one, a canonical on every new page, register and verify it and submit its sitemap; delete the old site from the webmaster tool once no users arrive (SOURCES: naver-site-move, 2026-11-30).
- Frequent main-address changes hurt the site's quality score: move only for a real need. Do not copy Naver's sample rule sending a whole host to the new home page.
- Naver collects pages first and analyses redirects later, so redirects take time to show (SOURCES: naver-redirects, 2026-11-30). If an old URL still shows, request collection of the new URL once; do not repeat it daily.

### Retention

| What | Keep | Source |
|---|---|---|
| Redirects (Google) | As long as possible, generally at least 1 year; for users, consider indefinitely | (SOURCES: site-move-guide, 2026-11-30) |
| Change of Address effect | 180 days | (SOURCES: change-of-address, 2026-11-30) |
| Old domain registration | At least 1 year | (SOURCES: change-of-address, 2026-11-30) |
| Redirects (Naver, Bing) | No official period; as long as for Google | (our advice) |

Name an owner for the old domain and redirect host for that period (our advice).

## Hash routes

- A fragment never reaches the server: `https://example.com/#/products` is requested as `https://example.com/`, so a server redirect cannot map one hash route to another.
- Google generally does not support fragments in URLs, so hash-route pages are usually indexed only as the base URL; the old property's Search Console data shows what was really indexed. Naver strips the fragment and does not interpret hash-bang URLs. Move to path routes with the History API.
- A script on the old entry page can read the hash and send the browser to the new path: users get there, but engines may not pass signals (Google wants JavaScript redirects only as a last resort, Naver asks for none), so report them as client-side only.
- The crawler reports `hash-route` links but runs no JavaScript, so it cannot test these redirects; test them in the project's Playwright suite (our advice).

## After the move

- Watch: the old-URL sitemap's indexed count falls toward zero as the new one rises; Page indexing shifts old to new without unexpected errors; new URLs gain impressions and clicks; logs show Googlebot and users moving to the new host.
- No engine gives a number that separates a normal dip from a failed move. Investigate at once on a spike of "Not found" or redirect errors; otherwise compare weekly, and treat no recovery trend after about 8 weeks on a medium site as failed (our advice). Then check, in order: leftover noindex or robots.txt blocks, redirects to wrong or missing URLs, other crawl-error spikes, server capacity, and sitemaps still listing old URLs.
- Re-run the redirect map test weekly for a month and crawl the new origin with a sitemap diff; monitor through logs, webmaster tools and the crawler, never an analytics script on money or sign-in pages (our advice).
- Keep the redirects and the old domain for the retention periods above; on Naver, block the old host in robots.txt only after its main pages show as moved.
