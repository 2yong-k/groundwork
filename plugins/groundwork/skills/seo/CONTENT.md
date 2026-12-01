# Content

What pages say and which to publish. Titles and markup: PAGES.md; queries: KEYWORDS.md; drops: INDEXING.md.

## People-first content

- Meeting every Google requirement does not guarantee crawling, indexing or serving; never promise a ranking.
- Audit with Google's self-assessment: question lists for content and quality, expertise and people-first content, a prose section on page experience, and search-engine-first warning signs (mass automation, chasing trends, only summarising others, no expertise, promising answers that do not exist, dates changed to look fresh). Report judgement, not a score. (SOURCES: people-first-guide, 2026-11-30)
- Set no word-count target: Google has no preferred length, mass adding or removing content to look fresh does not help, and a new date without a substantial change is a warning sign.
- Who, How, Why: a byline where readers expect one, linking to the author's background; never invent authors (AI headshots, made-up names, false credentials); disclose automation or AI where readers may ask how the page was made.
- Main content includes online tools, judged on effort, originality, skill and accuracy; citing a source does not replace original effort. A tool must do what it claims, or it is misleading functionality. Give the result first; ask for personal data only if the user goes on (our advice).
- Answer-first shape (our advice): the direct answer in the first paragraph, subheadings named after the questions, steps as lists, comparisons as tables. Nothing requests a featured snippet: Google picks them; `nosnippet` keeps a page out of all snippets, `data-nosnippet` hides a passage, and a low `max-snippet` reduces them without a guarantee (SOURCES: google-featured-snippets, 2026-12-01).
- Review pages need first-hand evidence, a reason for any "best" claim, and links to several sellers.
- The helpful content system no longer exists on its own: it became part of the core ranking systems in March 2024. (SOURCES: helpful-content-core, 2026-11-30) Never tell a user to "recover from the helpful content update".

## Spam policies

The page (updated 2026-11-23) names cloaking, doorway abuse, expired domain abuse, hacked content, hidden text and link abuse, keyword stuffing, link spam, machine-generated traffic, malicious practices, misleading functionality, scaled content abuse, scraping, site reputation abuse, sneaky redirects, thin affiliation and user-generated spam, plus legal removals, personal information removals, policy circumvention, and scam and fraud; Google may act on any spam, and spam now includes manipulating generative AI responses in Google Search. (SOURCES: spam-policies, 2026-11-30) The page gives no example; treat hidden text aimed at AI answers as in scope (our advice).

- **Scaled content abuse:** many pages generated mainly to manipulate rankings, however made (AI, scraped feeds, stitched, translated or synonymized copies, many sites hiding the scale). Google: exclude such content from Search. (SOURCES: spam-policies, 2026-11-30) See the publish rule below.
- **Doorway abuse:** similar pages closer to search results than a browseable hierarchy; pages or domains aimed at cities or regions that funnel to one page.
- **Site reputation abuse** (the page's heading: "Site reputation policy"): third-party content published on a host site "mainly because of that host site's already-established ranking signals". "Having third-party content alone isn't inconsistent with the site reputation policy": wire services, syndicated news, forums, editorial columns, marked affiliate links and ad units are fine. Review weighs presentation, quality, authorship and copies elsewhere. Quote the current page. (SOURCES: site-reputation-abuse, 2026-11-30) Since 2026-08-30 a manual action's impact does not apply for searchers inside the EEA, where the section may instead be separated and rank on its own; outside the EEA it affects the pages. (SOURCES: site-reputation-eea, 2026-11-30)
- **Back-button hijacking** (history tricks so Back does not return) is a malicious practice, enforced since 2026-06-15; ad-platform code is not banned as such, only pages that behave so. (SOURCES: back-button-hijacking, 2026-11-30) Test Back by hand on pages with interstitials, redirects or history scripts (our advice).
- **Expired domain abuse:** an old domain bought to rank low-value content; one reused for a new, original site is fine. **Thin affiliation:** merchant text copied; added prices, reviews or testing are fine. **Scraping:** an imported feed needs added value.
- **Keyword stuffing** includes phone-number lists and blocks listing the cities a page targets. **Hidden text** is spam, but accordions, tabs, sliders, tooltips and screen-reader text are allowed: never flag them.
- **Cloaking:** different content to users and engines to manipulate rankings. A paywall is not cloaking when Google sees what subscribers see (Flexible Sampling). Dynamic rendering is a workaround; completely different content for crawlers can be cloaking. Serve everyone the same server-rendered content (our advice); compare by user agent with the crawler (CRAWL.md).
- **Sneaky redirects:** users and engines sent to different places; moves, consolidation and post-login redirects are legitimate.
- **Machine-generated traffic** includes scraping Google results for rank checks: never build or suggest one; use Search Console (MEASUREMENT.md).
- **User-generated spam:** an abuse policy, signup records, `rel="ugc"` on user links, consider noindex on new users' posts until they earn a reputation. (SOURCES: ugc-abuse-guide, 2026-11-30)
- **Policy circumvention:** moving violating content to a subdomain or new site brings broader action (Top Stories and Discover lost); fix, noindex or remove it.

Spam updates re-run Google's spam systems; recovery can take months, and link credit lost to a link spam update does not return. Link the Search Status Dashboard (SOURCES: search-status-dashboard, 2026-11-30); never list updates from memory.

## AI-written content

- Google does not ban AI content; using automation mainly to manipulate rankings is scaled content abuse, whoever or whatever wrote it.
- Fact-check every AI output by hand before publishing, including titles, meta descriptions, structured data and alt text. In e-commerce, AI images carry IPTC `TrainedAlgorithmicMedia` metadata and AI product data is labelled. (SOURCES: genai-content-guidance, 2026-11-30)
- The rater guidelines (2025-09-11) say AI use alone does not set quality; pages made at scale with no original content rate lowest however made. (SOURCES: rater-guidelines, 2026-11-30) Rater data is not used directly in ranking: they are not a ranking checklist. (SOURCES: people-first-guide, 2026-11-30)
- Machine translation at scale without added value is scaled content abuse; Google reads language from visible content, not `lang` or the URL.

## Publish rule for data-made pages

A combination count (places x topics x services) counts candidates, not pages worth publishing; near-identical pages for each risk scaled content and doorway abuse. Google sets no numeric threshold. Publish a generated page as indexable only when all five hold (our advice):
1. It answers an intent no other page on the site answers (merge same-intent candidates first).
2. It holds data not on its siblings beyond a swapped name or count: original information, research or analysis.
3. A real offering exists (a real provider, product or listing), so it is not a funnel page.
4. A person would link to it from a browseable hierarchy, not only from a combination list.
5. Demand is shown (Search Console impressions or keyword data, KEYWORDS.md).

Any no: do not generate it, or merge it into its parent; if users need it, use the index-control rule below (our advice).
- A page with no data (a place with no provider, an empty result) answers 404, not a thin 200; an empty internal search page is Google's soft-404 example. Per-stack status: PAGES.md, NEXTJS.md.
- The sitemap lists only published, indexable, canonical URLs; `lastmod` is the last significant change, never a copyright-year edit.
- Regulated topics: check the law first. Robots rules, noindex or a sitemap omission never make a page lawful; a page that should not be published should not exist (our advice).
- After launch, a large share of generated URLs in "Crawled - currently not indexed" or "Discovered - currently not indexed" (both common, not errors) prompts a review of page value (our advice).
- Record the URL registry (pattern, source, count, pass) in the spec's search-visibility section, if any (our advice). Per record keep a stable id, the canonical path, `published` and `indexable` as separate flags, and the time of the last significant change; compute a sitemap shard from the stable key, never store its number (our advice).

## Index control by goal

One rule for content and crawl audits: ask the URL group's goal, then choose in this order (our advice).
1. The URL need not exist: do not create it. Permanently removed: 404 or 410.
2. A duplicate of a page that should rank: redirect or `rel="canonical"` to it, not noindex or robots.txt.
3. A page users need but the index should not hold (scaled or low-value pages, internal search results, account pages, non-production): `noindex` (meta or `X-Robots-Tag`) on a crawlable URL. Google still fetches it, fine unless the volume is huge. Private data needs authentication, not noindex.
4. Saving crawl load on a very large or fast-changing site, for worthless URL space (endless sort or filter variants, calendars): `Disallow` the pattern in robots.txt. Google's crawl-budget guide targets about 1 million+ unique pages changing weekly, 10,000+ changing daily, or many URLs in "Discovered - currently not indexed", as rough estimates. (SOURCES: crawl-budget, 2026-11-30) A blocked URL can still be listed without a description.
5. Never noindex and `Disallow` the same URL: the noindex is never read. To remove an indexed URL, keep it crawlable with noindex until it drops; block it afterwards only if crawl load matters.
6. Under roughly 10,000 URLs the crawl-load goal does not apply: use items 1 to 3 and add no robots.txt rules for crawl budget (our advice).

Say both in the audit: noindex does not save crawl; robots.txt does not remove a URL from the index (our advice). robots.txt and facets: CRAWL.md.

## Duplicate content

- Duplicates on your own site are no spam-policy violation and cause no manual action by themselves; copying others' content is different. Google picks one canonical per cluster: redirects and `rel="canonical"` are strong signals, sitemap inclusion weak; declaring a canonical is optional. Bing: no penalty, but diluted signals and slower indexing.
- Near-duplicate templates (same body, swapped place or service name) are one page: canonical or 301 to the primary; keep separate pages only when intent clearly changes (seasonal offers, local pricing, comparisons).
- Locale versions are duplicates only while the main content is untranslated; same-language regional variants with little difference are duplicates: pick one or localise. Audit: CRAWL.md.
- "Duplicate without user-selected canonical" works as intended: make the page differ substantially or consolidate. "Duplicate, Google chose different canonical than user": inspect Google's choice, then fix content or consolidate; never force the canonical. Generated pages that keep landing there are not different enough (our advice).
- Naver warns that several sites with identical content can lose exposure: never propose mirror or satellite sites. (SOURCES: naver-seo-basics, 2026-11-30)

## YMYL

- YMYL topics could significantly affect health or safety, financial security, or government, civics and society; most topics are not YMYL, and it is a spectrum. Accuracy must match well-established expert consensus. (SOURCES: rater-guidelines, 2026-11-30) Google gives these topics more weight on E-E-A-T; trust matters most, and E-E-A-T itself is not a ranking factor.
- Show who wrote and who reviewed, when it was written or updated, and the sources; state no unverified diagnosis, treatment effect or financial outcome (our advice).
- Google is designed to show no AI response when it could pose safety risks, violate policies or lack reliable consensus, such as sensitive YMYL topics or breaking news with limited coverage. (SOURCES: gen-ai-response-limits, 2026-11-30) More: AI-SEARCH.md.

## Links and off-page

- PageRank is still part of Google's core ranking systems: links count, but are not the only lever. (SOURCES: pagerank-core, 2026-11-30)
- Link spam: links that pass credit for money, goods, services or a free product; excessive exchanges; automated links; links required by terms; widget, footer or template links across sites; optimised anchors in guest posts or press releases; low-quality directory or forum links. Paid links are allowed with `rel="sponsored"` or `rel="nofollow"`. (SOURCES: spam-policies, 2026-11-30) With user money, never reward a link with airdrops, referrals, discounts or tokens (our advice).
- Outbound `rel`: `sponsored` for paid, `ugc` for user content, `nofollow` otherwise; inside your own site Google says robots.txt, not nofollow.
- Earning links: Google only says to tell people about the site and be active in communities; call no tactic Google-approved. What fits (our advice): publish something citable (original data, a working tool, docs, open source); announce real news; get listed where the project belongs; redirect broken inbound links; ask sites that mention you for a link. Seeking inauthentic mentions is not as helpful as it seems: never sell it as an AI tactic. (SOURCES: google-ai-optimization-guide, 2026-11-30)
- The Links report is a sample: tables up to 1,000 rows, exports up to 100,000, nofollow not shown; never a KPI. (SOURCES: gsc-links-report, 2026-11-30) Heavily linked pages that now 404 get a 301 to their closest equivalent (our advice).
- Spam links you did not build: no action. With no manual action and no bought links, stop weekly backlink audits.
- Disavow only when many artificial links caused, or will likely cause, a manual action; most sites never need it. Misuse can harm; a list is per property, replaces the last one, can take weeks, and needs a URL-prefix property (no Domain properties). File: `.txt`, UTF-8, one URL or `domain:example.com` per line, `#` comments, 2,048 characters per URL, 100,000 lines, 2 MB. (SOURCES: disavow-tool, 2026-11-30) Keep it in the repo with dated comments and edit it (our advice).
- "Unnatural links to your site": ask owners to remove or qualify links first, disavow the rest, request review. Its "impacts links" variant needs no action when you do not control the links. (SOURCES: unnatural-links-impacts, 2026-11-30) "Unnatural links from your site": remove or qualify paid outbound links, request review. Requests: INDEXING.md.

## Regulated verticals

For health care providers or treatments, financial products, crypto or other virtual assets, legal services, supplements or medical devices, mark the page or keyword "regulated: check the advertising law of the market you sell into, and ask counsel or the self-regulatory review body before publishing" (our advice).
- Repeat only law text quoted from a primary source, with the law's name, article, version date and link, and say: `This is not legal advice.` A missing rule never means "allowed" (our advice).
- Ask, one line each, owner "counsel or compliance" (our advice): markets seeing the page (audience and licence, not server); who may advertise; are testimonials, before/after, comparisons, "best" allowed; pre-approval; required disclosures; paid content and AI people; who is accountable.
- Flag as "regulated-vertical review needed" (our advice): testimonials; Review or AggregateRating markup; before/after images; "best", "No. 1", "guaranteed"; competitor comparisons; award badges; missing risk text; unlabelled paid links; AI-generated author personas.
- No Review or AggregateRating markup about a provider on its own pages: self-controlled reviews are ineligible for stars (SOURCES: review-snippet-rules, 2026-11-30), and testimonial rules may apply (our advice).
- Paid content needs a visible, nearby label in the reader's language and `rel="sponsored"`: neither replaces the other (our advice).
- US (secondary eCFR mirror; open the official text): 16 CFR 255.5, a material connection "must be disclosed clearly and conspicuously" (SOURCES: us-ftc-endorsement-guides, 2026-11-30); 16 CFR 465.2 bars fake or misrepresenting reviews. (SOURCES: us-ftc-review-rule, 2026-11-30)
- Korea: KOREA.md, "Advertising law: a worked example".
- Ship only after the named owner signs off in the pull request (our advice).
