# Korean

Read this when the service is in Korean: pages or an app in Korean (P5's languages in a groundwork project, or the one language the site is in), wherever its users live. Naver is a target engine then, like Google and Bing, and Daum is optional; other languages' local engines: LANGUAGE-ENGINES.md. Korean source text appears here as our English translation; Korean terms are romanized.

## Naver Search Advisor

- Naver indexes sites that never registered; registering adds the reports and requests below (SOURCES: naver-start-register, 2026-12-01).
- Naver registers a site per host (www.example.com), never per path (SOURCES: naver-site-registration, 2026-11-30). Register production only, never staging; the verification tag, canonical host and sitemap host are production's (our advice).
- Verify with an HTML file or `<meta name="naver-site-verification" content="...">` in the server HTML `<head>`: a tag in `<body>` is excluded, and verification runs no JavaScript, has no DNS method and follows only HTTP 301 or 302 redirects, never a JavaScript, meta-refresh or cookie one (SOURCES: naver-start-register, 2026-12-01). In Next.js the tag goes in the root layout's static metadata (NEXTJS.md); other failures: LAUNCH.md.
- Sitemaps and RSS are "content feeds" that Naver samples by its own priority: hints, not orders. A sitemap index works, and a `Sitemap:` line in robots.txt can help collection (SOURCES: naver-robots, 2026-11-30); feed URLs must be on the verified site; RSS needs full text. Naver rejects a sitemap file of 10 MB or more or with 50,000 or more URLs (SOURCES: naver-sitemap, 2026-11-30); split with an index well under both (our advice).
- A collection request is limited per site, takes one day to several weeks and guarantees nothing; never repeat it daily. To remove a page: delete it, confirm 404, then file the page-exclusion request (SOURCES: naver-crawl-request, 2026-11-30). To keep a live page out, use robots meta `noindex`. Naver also takes IndexNow (LAUNCH.md).
- One host and one URL per page: 301 the www or bare variant by HTTP, not JavaScript; rel=canonical only where a redirect is hard; no underscore in host names. Moves: MIGRATIONS.md.
- Naver's status rules: missing 404, login-only 403, moved 301, maintenance 503; a 200 error page may be indexed as content.
- Naver's content guide: real expertise and experience, one consistent topic, no copying or stitching, key facts as text rather than only images, a maintained site; with AI tools, add the operator's own experience and view. An ambiguous or common-noun brand name is hard to read as "go to this site": check it before choosing the domain (SOURCES: naver-content-guide, 2026-11-30).
- Naver's 2026 spam list includes cloaking by user agent or referrer, link spam, expired-domain abuse, hacked content, hidden text, keyword repetition, bait titles, mass low-quality pages and scraping; the test is the pattern (scale, sameness, no added value), not the tool. Forwarding a domain to pass its strength can penalise both sites. Hacked: Search Advisor's URL inspection shows the HTML Yeti gets; after cleanup, file the exposure report form (SOURCES: naver-spam, 2026-11-30).

## Yeti

- Naver's web crawler is Yeti: user agent contains `Yeti/1.1`, robots.txt token `Yeti`. Ads-Naver (ad landing pages) and Blueno (link previews) are separate robots that may not follow robots.txt fully: private content needs a login (SOURCES: naver-robots, 2026-11-30).
- Verify a visit by user agent plus reverse DNS: `nslookup <ip>` must give a name ending in `.naver.com` that looks up to the same IP. Naver's IP range list (JSON, CIDR) may change without notice: automated matching only, never an allow or block list (SOURCES: yeti-verification, 2026-11-30).
- Never block Naver by IP; limit a crawler with robots.txt (SOURCES: naver-site-registration, 2026-11-30). When a site is missing from Naver, first check that no firewall or bot protection blocks Yeti (our advice).
- robots.txt answers: 5xx means disallow all (an earlier good copy may be used for a while), so one outage can stop Naver crawling the site; 4xx means allow all; 3xx is followed up to 5 hops (SOURCES: naver-robots, 2026-11-30). Google differs: CRAWL.md. Keep JS, CSS and favicons open.
- Naver renders with a current Chromium-based renderer, but at many times the cost, so it asks for server-rendered main content. It indexes static HTML first when scripts are not fetched, strips `#` fragments and caches scripts. For a Korean-language SPA: server HTML for the main content, real `<a href>` links, no `#` or `#!` URLs, no timestamp or hash query on script URLs, HTTP redirects only (SOURCES: naver-js, 2026-11-30).
- Next.js lists Yeti among its HTML-limited bots, so Yeti gets metadata in `<head>` (SOURCES: next-html-limited-bots, 2026-11-30); re-check after each Next upgrade (NEXTJS.md). Serving different content by user agent is cloaking on Naver.

## Integrated search

- Results combine collections (by document format) and smart blocks (by intent), and smart blocks can be personalised: no layout is fixed. Run each target query live, note the blocks above the web results and who holds the top, and repeat monthly (our advice).
- The "popular posts" block, which replaced VIEW, holds Naver-hosted blog and cafe posts; on experience, review, travel and food queries a company site competes for the web area (SOURCES: naver-popular-posts, 2026-11-30).
- Since 2026-10-15 web, blog, cafe, Q&A and video results share one template, and the related-documents and related-channels extras are gone (SOURCES: naver-search-screen, 2026-11-30). Blog posts can rank in the web area; tab names change, so never hard-code them.
- C-Rank and D.I.A. are Naver blog and cafe ranking terms; never apply them to a company website.
- On health, money and government topics expect official sources to outrank a new commercial site; aim at queries a specific, first-hand answer can win (our advice).
- AI Briefing answers at the top of results with source links, leaning on official sources and, for experience queries, Naver blogs, cafes and clips. Naver publishes no opt-in or opt-out for it (SOURCES: naver-ai-briefing, 2026-11-30); `nosourceinfo` (below) covers only the AI site description.
- Choose the channel per query (our advice): a place-bound business registers in Smart Place first (LOCAL.md); experience, review, beauty and product-comparison queries may need a Naver blog more than the site; brand, product, documentation, transaction and official-fact queries need the website. Link out to Naver booking or payment widgets; embedded they are external code, never on money pages.

## Display changes

- Naver stopped FAQ results on 2026-07-09 KST (SOURCES: naver-faq-howto, 2026-11-30) and HowTo step cards on 2026-10-15 (SOURCES: naver-display-changes, 2026-11-30). Leftover markup is harmless; promise neither. Google's FAQ status: PAGES.md.
- Also from 2026-10-15: breadcrumbs on a second line under the site name; address, rating, recipe, review and other markup shown as a short summary; favicon 32 px or larger (SOURCES: naver-display-changes, 2026-11-30).
- Related-channels markup (Organization or Person JSON-LD with name, url and sameAs on the root page) is still documented, but its box is gone (SOURCES: naver-search-screen, 2026-11-30): optional, low priority. BreadcrumbList names must not be generic ("home").
- Naver reads robots meta `noindex`, `nofollow` and `nosourceinfo` and an absolute canonical (SOURCES: naver-markup, 2026-11-30). `nosourceinfo` stops the AI-written description of the site: not by default (it helps unknown brands), only where wording must not be paraphrased, such as regulated claims (our advice).
- `og:image` over 150x150 px, at least 5,000 bytes, no wider than 3:1, unique per page; titles and descriptions unique and not stuffed (SOURCES: naver-og-image, 2026-11-30).
- Info only: Naver's guide calls two or more `<h1>` hard to understand; never report it as an error (PAGES.md).

## Reports and lags

- The click and impression report counts web-search areas only (blog, popular posts, information boxes and ads are out, so real exposure is larger), keeps 90 days, runs on data a week old (a "last 7 days" view is two to three weeks old) and lists the top 30 queries and pages. Export a copy for history (SOURCES: naver-reports, 2026-11-30).
- Site diagnosis counts indexed, collection-restricted, index-excluded and SEO pages from the last 90 days; a type's URL list downloads up to 2,000 URLs; spot-check indexed pages with `site:`. A new site waits about a week; a fix shows only after Yeti revisits (SOURCES: naver-site-diagnosis, 2026-11-30).
- In October 2026 these numbers moved to a new system; a graph can jump with no site change. Read that notice before hunting a fault (SOURCES: naver-stats-change, 2026-11-30).
- New content shows up to a week after Yeti's visit (SOURCES: naver-site-registration, 2026-11-30); use longer monitoring windows than for Google (our advice).
- Naver Analytics loads a Naver-hosted script: third-party code, never by default, never on money or sign-in pages (MEASUREMENT.md).

## Daum (optional)

- Daum is optional for a Korean service: register it when the owner asks (our advice). Its webmaster tool is for domain owners only, not personal blogs or personal social accounts, and Daum's help marks it Beta (SOURCES: daum-webmaster-scope, 2026-12-01). You enter it with a PIN per site URL that resets after 24 months (SOURCES: daum-webmaster, 2026-11-30); it shows period statistics charts of crawler collection, indexing, and search exposure and clicks and takes collection requests, and a site Daum's crawler can collect can appear in search whether registered or not (SOURCES: daum-webmaster-features, 2026-12-09).
- Ownership: Daum's screen may also give a code for robots.txt besides the PIN. Copy the exact line from Daum's own screen into robots.txt when it asks for one, and never write that line from memory (our advice).
- Next.js `robots.ts` prints extra `Key: value` lines only inside a user-agent group, through a rule's `other` field (SOURCES: next-robots-other, 2026-12-01). If Daum's line has another shape or must stand outside a group, serve robots.txt from a route handler (`app/robots.txt/route.ts`) instead: the same rules, the same `Sitemap:` line, `text/plain`, and the copied line (our advice). The scaffold's robots route stays as it is until then.
- Seed URLs: RSS, Atom, a list page (first page only), or a sitemap or sitemap index; a sitemap holds at most 50,000 URLs and 50 MB, all on one host, and collection can take months (SOURCES: daum-seed-url, 2026-12-01). Give the sitemap index as the seed (our advice). Daum is not an IndexNow engine (SOURCES: indexnow-engines, 2026-11-30).
- Daum's tool and help pages are Beta and may move: read them again before quoting them (our advice).
- The crawler's user agent contains `Daum/4.1`, its robots.txt token is `Daum` (any case), and previews come from `Daum-Preview/1.0`; the format may change without notice (SOURCES: daum-crawler, 2026-11-30).
- Page missing on Daum: its checklist names a blocked crawler, 4xx or 5xx, adult or ad-heavy content, duplicates across hosts, hidden text, machine-made, scraped or machine-translated documents, and pages hard to parse, such as those with excessive JavaScript (SOURCES: daum-not-shown, 2026-11-30).
- No Daum page we read shows a performance report: use server logs filtered on those user agents (our advice).

## Kakao share previews

- KakaoTalk fetches links as `facebookexternalhit/1.1;kakaotalk-scrap/1.0`; no firewall or login may block it. It needs 200 `text/html` on port 80 or 443 with og tags in the server HTML: tags added by front-end script are missed, duplicates break the preview, and a different `og:url` makes Kakao read that page. Images: JPG, JPEG or PNG, tuned to 800x400 (2:1) with a smart crop (SOURCES: kakao-share, 2026-11-30).
- Previews are cached: clear one in Kakao Developers (Tools, Reset tools, OG cache), then test in a new chat room (SOURCES: kakao-og-cache, 2026-11-30).
- Next.js lists `facebookexternalhit` among its HTML-limited bots, so Kakao gets `<head>` metadata when it sends that string (SOURCES: next-html-limited-bots, 2026-11-30).

## Advertising law: a worked example

The general rule for regulated topics is in CONTENT.md; this applies it to a Korean medical site. Law text is our English translation; open the link before quoting, since it changes.

- Medical Service Act, Act No. 21111, in force 2026-11-12 (SOURCES: medical-service-act, 2026-11-30):
  - Art. 56(1): only a medical institution's founder or head, or a medical professional, may advertise medical care, internet included. A content site promoting named clinics is itself at risk: decide whether to publish before how to rank.
  - Art. 56(2) bans, among 15 items: testimonials that may mislead about the effect, false content, comparison with other providers, disparagement, surgery scenes, leaving out serious side effects, exaggeration, unlawful titles, award or "recommended" claims (with exceptions), and ads that skipped pre-review.
  - Art. 57: ads in the press, outdoor and internet media the Act and its Enforcement Decree list need prior review by a self-regulatory body; ads of basic facts only (name, address, phone, departments, staff) are exempt; approval lasts 3 years (SOURCES: medical-service-act-57, 2026-11-30). The text names no "own website": ask the review body, and treat any clinic page beyond basic facts as needing review (our advice).
- The Ministry of Health and Welfare said in 2022 that a paid patient post whose content the clinic sets or induces is advertising and that the provider answers for third-party ads; a Ministry statement, not a ruling (SOURCES: mohw-testimonials, 2026-11-30).
- For the SEO work: no Review or AggregateRating markup or review section on clinic pages; "[treatment] results" or "[provider] reviews" queries invite banned content, so they are not a provider's page targets; robots.txt, `noindex` or a sitemap omission never makes a page lawful (our advice).
- Korea Fair Trade Commission endorsement guideline, FTC rule No. 499, in force 2026-06-01, under Art. 3 of the Fair Labeling and Advertising Act (SOURCES: kftc-endorsement, 2026-11-30):
  - Disclose any economic interest (cash, the product, vouchers, points, discounts, employment) in every post.
  - Label in the same post, next to the endorsement, in the title or first part; not in a comment or behind "see more". Plain words ("received payment", "sponsored product"); the Korean hashtags for "advertisement" and "sponsored" (gwanggo, hyeopchan) count; "experience review", "gift" or "collaboration" do not, nor English "AD", "PR" or "Sponsor" for Korean readers. Video: at start and end, about every 5 minutes.
  - Disclose an AI-generated virtual endorser as such; advertiser or agency staff posting on blogs, cafes or social media are endorsers.
  - The guideline never mentions link attributes: a paid link needs the visible label and `rel="sponsored"` (our advice).
- The guideline changed on 2024-12-01 and 2026-06-01: keep the name, article and link, not the text.

This is not legal advice.
