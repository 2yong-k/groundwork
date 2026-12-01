# NNNN — Search visibility
Status: proposed <!-- on approval, change it to `approved (YYYY-MM-DD)` -->
Date: YYYY-MM-DD

## Context
Host, slash and slug changes after launch are a site move: weeks of fluctuation in search, and redirects kept for a year or more. What is not in the first HTML a crawler gets is found late or not at all. The searchable surface, the engines, the AI crawlers and the measurement decide the head tags, the robots and sitemap routes, the CSP and the privacy policy, so they are settled before the first public page is built.

## Decision
- **Searchable surface.** {{search_surface}}.
- **Canonical origin.** {{canonical_origin}}. Canonical links, the sitemap and robots.txt use it in every environment.
- **URL form.** {{url_form}}.
- **Rendering.** {{public_rendering}}.
- **Engines and verification.** {{search_engines}}.
- **Measurement.** {{search_measurement}}.
- **AI crawlers.** {{ai_crawler_policy}}.
- (native app · webview shell) **App links.** {{app_link_paths}}. Keep this line only in projects with a native app or webview shell on.
- Non-production is behind auth by default; if public, `X-Robots-Tag: noindex` on every response decided from the run-time environment, robots.txt open to search crawlers, no sitemap submission or IndexNow calls; production never sends noindex or a disallow-all robots.txt.
- Index control by goal: do not create the URL; 404/410 when removed; redirect or canonical for duplicates; noindex on a crawlable URL to keep a needed page out; robots.txt only to save crawl load on very large sites; never noindex and Disallow on one URL.
- Data-made pages: none at launch; a later pattern enters the spec's URL registry only after the skill's publish rule passes.
- No outside script for SEO or verification; no personal data in URLs, titles or events; the privacy policy lists every measurement tool.
- Links: none bought, sold, exchanged or rewarded; paid or affiliate links carry `rel="sponsored"` and, where the market's law asks, a visible disclosure.
- (regulated vertical) Claims pages need the named owner's sign-off; review and rating markup and testimonials stay off until then. Keep this line only in projects in a regulated vertical.

## Alternatives
- Client-only rendering of public pages: less server work, but crawlers that run no script see an empty page, and the others find the content late.
- `Disallow: /` in robots.txt on staging: one line, but a blocked URL can still be indexed from links because its noindex is never read, and copied to production by mistake it takes the site out of search.
- GA or GTM for measurement or verification: familiar reports, but an outside script that the CSP and the money pages forbid, and a verification that breaks when the tag goes.
- A staging canonical on its own host: staging pages point at themselves, but one build promoted to production cannot change it on prerendered pages, so production would carry the staging host.

## Consequences
- A new public page type enters the spec's page types table and the route registry before it ships.
- A change of host, slash rule or slug scheme is a site move, with redirects kept for a year or more.
- Adding an analytics tool changes the CSP and the privacy policy.
- The AI crawlers answer is checked again every year.

## How to verify
- The e2e SEO check and the `isIndexableEnv` unit test pass.
- After the first production deploy, the groundwork:seo launch checklist passes.
- A green check means eligible for search features, not shown.
