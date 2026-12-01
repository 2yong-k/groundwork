# Page audit

Audit one page type at a time (one sample URL per type), not every URL: a template fault repeats on every page of its type (our advice). For each sample read three things: the raw HTML and headers, the rendered page, and what the engines report.

```text
node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/guides/sample-topic --max 1 --json page.json
```

It fetches robots.txt and that URL; the JSON holds status, redirects, canonical, robots meta and header, title, description, h1 count, HTML size and JSON-LD errors. For the rendered page use the project's Playwright, or ask the user for the URL Inspection live test (rendered HTML, screenshot, blocked resources); caveats in INDEXING.md. Main content and links belong in the first HTML: Google may skip rendering non-200 responses and not every bot runs JavaScript.

## Titles and snippets

- Each page has its own descriptive, concise `<title>`: no keyword lists or boilerplate, the brand once at one end, in the page's language. There is no length limit, only truncation: flag empty, duplicate and boilerplate titles, not a character count.
- Google builds the title link from the title, the main visible title, headings, `og:title`, anchors and WebSite markup, and may replace a half-empty, obsolete or inaccurate title. Make the title, the first visible h1 and `og:title` agree; drop stale years; changes show after a recrawl, days to weeks later.
- The meta description is optional and sometimes used for the snippet: a unique summary per page, generated from the page's data if needed, never a keyword list or shared text. The title, the description and the visible body come from the same data source, so a number never differs between them.
- Snippet controls: `nosnippet`, `max-snippet:[n]`, and `data-nosnippet` on a `span`, `div` or `section`. Use them only on purpose; they reduce what searchers see.
- Google ignores `<meta name="keywords">`, `rel=next/prev` and `nositelinkssearchbox`: do not generate them. Google detects the language from visible text, not `lang`; set `lang` for accessibility, not as a search lever.

## Headings

Heading count is not an SEO check. Never fail or flag "more than one h1" or "no single h1" as an SEO error. Check one thing: the page has a clearly most prominent main heading whose text agrees with the `<title>` (our advice). Report the h1 count only as information. Google says there is no ideal number of headings and that heading order does not matter to it; when several headings look equally prominent it may use the first for the title link, so put the real title in the first visible h1. Semantic elements and heading order serve people and screen readers: raise several h1, an empty heading or a skipped level as an accessibility and clarity note (see Accessibility overlap), not as an SEO finding.

## Canonical

- Canonical signals, strongest first: redirects and `rel=canonical` (strong), sitemap inclusion (weak). They stack, none is required, and Google picks a canonical itself when none is given. A canonical is a hint, not a command, and not a noindex.
- Audit rules: one absolute URL; the element counts only inside `<head>`; a self-referencing canonical on the canonical page; no fragment; the same URL in the sitemap and the canonical; internal links point to the canonical form; canonical links carrying `hreflang`, `lang`, `media` or `type` are ignored; use the `Link` header for PDFs and other non-HTML files.
- One method (element or `Link` header) is a convenience, not a rule: flag two signals only when they disagree.
- Never use robots.txt, noindex (it removes the page) or the URL removal tool to choose a canonical. If JavaScript sets `rel=canonical`, it uses the same value as the HTML; if the HTML has none, JavaScript may add it. Flag canonicals that point to a noindex, redirected or robots-blocked URL (our advice).
- Host, protocol and trailing-slash variants are separate URLs, and paths are case-sensitive: pick one form and permanently redirect (301 or 308) the others to it. Permanent redirects make the target canonical; temporary ones (302, 303, 307) keep the source.
- Put a stable record ID in the slug; an old slug permanently redirects to the current one (our advice).
- Keep URLs short, consistent and readable: words beside the ID, not a bare ID, hyphens between words, no repeated keywords. Keywords in the path alone have hardly any effect beyond breadcrumbs (SOURCES: url-structure, 2026-11-30), so never change live URLs for keywords: that is a site move (MIGRATIONS.md) (our advice).
- Duplicate and near-duplicate content: CONTENT.md. Language alternates and hreflang: CRAWL.md.

## Robots directives

- Google supports the same rules in `<meta name="robots">` and `X-Robots-Tag`: `all`, `noindex`, `nofollow`, `none` (both), `nosnippet`, `indexifembedded` (only with noindex), `max-snippet`, `max-image-preview:none|standard|large`, `max-video-preview`, `notranslate`, `noimageindex`, `unavailable_after:<date>`; tokens are case-insensitive (SOURCES: robots-meta-tag, 2026-11-30). Without `max-image-preview` Google may show only a default-size preview, so content sites set `max-image-preview:large` (SOURCES: robots-meta-tag, 2026-11-30).
- `name="robots"` addresses all crawlers; `googlebot` and `googlebot-news` are the only Google names. Rules from several tags add up and the most restrictive wins. Use `X-Robots-Tag` for PDFs and images; a `bot: rule` prefix limits it to one crawler.
- Google reads a robots meta tag even in `<body>` (documented 2026-03-24, behaviour unchanged), but the audit still requires it in `<head>` (SOURCES: robots-meta-tag, 2026-11-30).
- Never ship noindex in the first HTML and remove it with JavaScript: Google may skip rendering a noindex page, so the script may never run. Prefer a real status code to JavaScript adding noindex.
- A URL blocked in robots.txt is never fetched, so its noindex is never seen, and it can still be indexed from links; noindex inside robots.txt is unsupported. Which tool fits which goal (do not create the URL, 404, redirect, canonical, noindex, robots.txt): CONTENT.md. Run-time noindex on non-production: NEXTJS.md or STACKS.md.

## Status of missing records

A missing record (a deleted product, an unknown slug, an empty query) must answer a real 404 where the framework can:

1. Run the existence check before any streamed response starts (before a loading state or suspended content), so the status can still be 404.
2. On a framework whose cached or streamed pages fix the status at 200 once the shell is sent (Next.js with Cache Components), do a cheap existence check in front of the page (Next.js `proxy`) and answer 404. Mechanics per framework: NEXTJS.md, STACKS.md.
3. Where a 200 cannot be avoided, the page must carry `noindex`; accept that only as the fallback.

Check: request one known-missing URL per page type with a normal user agent. Pass: status 404 (or 410), or status 200 with a `noindex` robots meta. A 200 without noindex always fails. Do not demand "404 only" for framework-rendered misses; with Cache Components the status can change with cache state and user agent, so an exact-404 test flakes (our advice).

- Do not redirect removed URLs to the home page or an unrelated page: Google treats that as a soft 404. Redirect only to a true replacement; otherwise 404 or 410.
- Client-rendered apps that cannot set a status: a JavaScript redirect to a URL that answers 404, or JavaScript that adds noindex to the error view; a real status code is better.

## Structured data

- JSON-LD, marking up only what readers see on that page. Misleading markup can bring a manual action that removes rich-result eligibility, not ranking. A passing test means eligible, not shown; featured snippets cannot be requested.
- Google accepts JSON-LD added by JavaScript, but server HTML avoids mismatch and keeps shopping crawls frequent; never add it through a tag manager (our advice). Escape `<` as `\u003c`; the block needs no nonce or CSP exception (NEXTJS.md).
- Use the most specific type; nest related items under the page's main type or link blocks with `@id`; put the same markup on duplicate URLs, not only on the canonical; never block pages that carry markup with robots.txt or noindex.
- Dates: a labelled visible date; visible published equals `datePublished`, visible updated equals `dateModified`; no future or event dates; changed only with a real update. Show it in `<time datetime>` so the values can be compared (our advice).
- Authors: one `author` per visible author, name only in `name`, `url` or `sameAs` to a real author page.
- Visible-text match (our advice): take fixed leaf fields (name, headline, price, rating, review count, phone, address, breadcrumb labels, dates), normalise both sides (NFKC, whitespace, case) and require each in the rendered `innerText`; breadcrumb names equal the visible trail in order; compare numbers tolerant of locale formats.
- Validate with the Rich Results Test (Google eligibility) and the Schema Markup Validator (syntax); site names need the latter and URL Inspection (SOURCES: sd-test-tools, 2026-11-30). The user runs them on a public URL, never in per-change checks (our advice).
- Home page: WebSite markup (`name`, `url`, `alternateName`) gives the site name, one per domain or subdomain, none per subdirectory, kept consistent with `og:site_name` and the title; duplicate home pages carry the same markup. Organization uses the same names and a `logo` of 112x112 px or more.
- A type with no Google feature (`CollectionPage`) is harmless; promise no result.

### Current types

Google's search gallery lists 25 entries: Article, Breadcrumb, Carousel, Course list, Dataset, Discussion forum, Education Q&A, Employer aggregate rating, Event, Image metadata, Job posting, Local business, Math solver, Movie, Organization, Product, Profile page, Q&A, Recipe, Review snippet, Software app, Speakable, Subscription and paywalled content, Vacation rental, Video (SOURCES: rich-result-types, 2026-11-30). Dataset markup feeds Dataset Search only, not Google Search (SOURCES: structured-data-removals, 2026-11-30).

### Required properties by type

Requirements live only on each type's page, `https://developers.google.com/search/docs/appearance/structured-data/<page>`; to re-check a row, compare that page's "Last updated" date with this table's (SOURCES: required-properties, 2026-11-30).

| Type | Page | Required | Note |
|---|---|---|---|
| Article, NewsArticle, BlogPosting | `article` | none | headline, image, dates, authors recommended |
| BreadcrumbList | `breadcrumb` | at least two `ListItem`, each `position` and `name`; `item` except on the last | a typical user path, not the URL structure |
| Event | `event` | `name`, `startDate`, `location` (Place with `name`, `address`) | physical, public events; online properties removed 2025-06-05 |
| LocalBusiness | `local-business` | `name`, `address` | LOCAL.md |
| Organization | `organization` | none | |
| Product snippet | `product-snippet` | `name` and one of `review`, `aggregateRating`, `offers` | no direct purchase |
| Merchant listing | `merchant-listing` | `name`, `image`, `offers` as `Offer` (not `AggregateOffer`) with `price` above 0 and `priceCurrency` | SHOPPING-AND-NEWS.md |
| ProfilePage | `profile-page` | `mainEntity`: Person or Organization with `name` or `alternateName` | |
| DiscussionForumPosting | `discussion-forum` | `author` with `name`, `datePublished`, one of `text`, `image`, `video` | |
| QAPage | `qapage` | one `Question` in `mainEntity` with `answerCount` and an `acceptedAnswer` or `suggestedAnswer` | one per page |
| Review, AggregateRating | `review-snippet` | Review: `author`, `reviewRating.ratingValue`, `itemReviewed` unless nested. AggregateRating: `ratingValue` and `ratingCount` or `reviewCount` | rules below |
| SoftwareApplication, MobileApplication, WebApplication | `software-app` | `name`, `offers.price` (0 if free), `aggregateRating` or `review` | no real ratings, no result |
| VideoObject | `video` | `name`, `thumbnailUrl`, `uploadDate` | |
| Recipe | `recipe` | `image`, `name` | |
| JobPosting | `job-posting` | `title`, `description`, `datePosted`, `hiringOrganization`, `jobLocation` | |

Stars come from real users: a business controlling reviews about itself (own LocalBusiness or Organization markup, an embedded widget) gets none, and fake or undisclosed incentivized reviews are banned (SOURCES: review-snippet-rules, 2026-11-30).

### Deprecated

- FAQ rich results: not shown since 2026-05-07, docs removed 2026-06-15; FAQPage markup is harmless but earns nothing; never recommend it (SOURCES: faq-rich-results, 2026-11-30). Naver: KOREA.md.
- HowTo rich results: gone on mobile from August 2023 and on desktop from 2023-09-13; do not generate HowTo markup (SOURCES: howto-rich-results, 2026-11-30).
- Sitelinks search box: removed 2024-11-21; old `SearchAction` markup is harmless (SOURCES: sitelinks-search-box, 2026-11-30).
- Phased out from 2025-06-12: Book Actions, Course Info, Claim Review, Estimated Salary, Learning Video, Special Announcement, Vehicle Listing; Search Console and the Rich Results Test dropped the six others from 2025-09-09, and Book Actions is unclear since its notice was withdrawn 2025-11-05. Practice problem docs removed 2026-01-06. Rankings unaffected (SOURCES: structured-data-removals, 2026-11-30).
- data-vocabulary.org breadcrumb markup is no longer eligible.

## Share cards

- Share tags decide how a link previews in messengers and social apps. Google documents no ranking use for them, though it may read `og:title` for a title link (Titles and snippets) and `og:image` for a result thumbnail (SOURCES: google-images, 2026-11-30).
- Open Graph requires `og:title`, `og:type`, `og:image`, `og:url`; add `og:description`, `og:site_name`, `og:locale`, `og:image:alt` (a description, not a caption), `og:image:width`, `og:image:height`. The first of duplicate tags wins (SOURCES: open-graph-required, 2026-11-30).
- Share image: public HTTPS. Meta recommends at least 1080 px wide plus the width and height tags so the first share renders (600 px is for link ads), JPEG, GIF or PNG; it caches by URL, so a changed image needs a new URL; its Sharing Debugger re-scrapes, else about every 24 hours (SOURCES: meta-sharing, 2026-11-30). Default: 1200x630 JPG or PNG under 5 MB (our advice). It is not a Meta rule.
- X: set `twitter:card` explicitly (`summary_large_image` for a large image); without it X may render only a small summary card. Other tags fall back to Open Graph. Large-card image: 2:1, at least 300x157, at most 4096x4096, under 5 MB, JPG, PNG, WEBP or GIF, no SVG; `twitter:title` up to 70 characters, `twitter:description` 200, `twitter:image:alt` 420; cards refresh about every seven days. (archived copy of X's page) (SOURCES: x-card-markup, 2026-11-30).
- Debuggers need a public URL, and crawl.mjs does not read share tags. Read the tags in the raw HTML (the project's Playwright with JavaScript off, STACKS.md), then run crawl.mjs on the `og:image` URL alone with `--max 1 --json <file>`: in the JSON, expect `status` 200 and a `contentType` starting `image/`. An image on another host is its own origin, with its own robots.txt (our advice).
- A framework that streams metadata into `<body>` gives preview bots `<head>` metadata only if they are on its HTML-limited list (NEXTJS.md). KakaoTalk and Naver previews: KOREA.md.

## Images

- Content images use `<img src>` (or `<picture>`); Google does not index CSS background images.
- Google Search takes BMP, GIF, JPEG, PNG, WebP, SVG and AVIF in `img src`; with `srcset` keep a fallback `src`, keep the extension matching the type, and keep one stable URL per image (SOURCES: google-images, 2026-11-30).
- Alt text describes the image in context, no stuffing; decorative images take `alt=""`; an image link with empty alt is a link with no anchor text.
- Native lazy loading is fine; never lazy-load the LCP image or content visible at load; give width and height or CSS `aspect-ratio`.
- Result thumbnail: set a representative `og:image` or `primaryImageOfPage`, not a logo, an image of text or an extreme aspect ratio (SOURCES: google-images, 2026-11-30). Discover images: SHOPPING-AND-NEWS.md.
- Images in structured data are crawlable, indexable and show the marked-up item; for Article and merchant listings give several images of at least 50,000 pixels (width times height) in 16:9, 4:3 and 1:1.
- An image sitemap is optional, for images reached only by JavaScript.

## Video

- Google finds video in `video`, `embed`, `iframe` and `object`. A video result needs an indexed watch page (one video is its main purpose) where the video loads without user action and is not hidden. A blog post or product page with a video is not a watch page but may get a video badge.
- Markup: required properties in the table; recommend `contentUrl` (the file) over `embedUrl` (the player), plus `description`, `duration`, `creator` or `author`, `expires`, `regionsAllowed` or `ineligibleRegion`.
- Thumbnail: BMP, GIF, JPEG, PNG, WebP, SVG or AVIF; at least 60x30 px; at least 80 percent of pixels opaque; not robots-blocked or behind login; one stable URL across `poster`, markup and sitemap.
- Key moments: `Clip` or `SeekToAction` markup; `nosnippet` opts out; previews need Google to fetch the file.
- With a third-party player your watch page still needs markup; check the host lets Google fetch the file.
- A video sitemap is optional; `content_loc` is never the page URL.

## Favicon

Google shows a favicon from a `<link rel="icon">` (or `shortcut icon`, `apple-touch-icon`) on the home page: one per hostname, square, at least 8x8 px, 48x48 or larger recommended, at a stable URL that Googlebot-Image may crawl, on a crawlable home page. Formats: BMP, GIF, ICO, PNG, JPEG, PPM, TIFF; SVG is not listed. The 2026-08-28 docs change only made the list explicit, so do not call SVG newly removed (SOURCES: favicon-rules, 2026-11-30). Ship a PNG or ICO of 48 px or more next to any SVG icon (our advice).

## Core Web Vitals

- Field data decides: real users in CrUX, at the 75th percentile, mobile and desktop judged apart, all three passing. Good: LCP 2.5 s or less, INP 200 ms or less, CLS 0.1 or less (SOURCES: cwv-thresholds, 2026-11-30).
- Lighthouse is a diagnostic: one simulated cold load. When lab and field disagree, trust field. Lab has no INP and uses Total Blocking Time instead (SOURCES: cwv-tools, 2026-11-30). Google does not document the Lighthouse score as a ranking input. Gate on metrics, not the score, and name metrics rather than Lighthouse audit IDs, which change between versions (our advice).
- CrUX is a 28-day rolling window refreshed daily, so a fix shows after weeks (SOURCES: crux-window, 2026-11-30). It covers only public pages (200 after redirects, no noindex) with enough traffic; a thin URL falls back to origin data; query strings are stripped; only opted-in Chrome users on desktop and Android count, so iOS and WebView users are invisible. In the stable metrics a single-page app's client-side routes count as its first page view (SOURCES: crux-methodology, 2026-11-30). No field data: own measurement in MEASUREMENT.md.
- Search Console's Core Web Vitals report groups similar URLs, gives each group its worst metric, splits mobile and desktop, samples indexed URLs only, and assigns data to the actual URL, not its canonical. "Start tracking" opens a four-week window and does not trigger recrawling (SOURCES: gsc-cwv-report, 2026-11-30).
- No single page-experience signal exists; Core Web Vitals are used by ranking systems, while HTTPS, ads and interstitials do not directly raise rank. Google shows the most relevant page even with poor page experience: fix content and indexing first and do not chase a perfect score (SOURCES: page-experience, 2026-11-30).
- Fixes. LCP: check server time and redirects first; the LCP image in the first HTML as a real `src`, never lazy, `fetchpriority="high"` on one or two images. INP: no long tasks, small handlers that yield, a small DOM, less JavaScript on read-only pages. CLS: image dimensions, reserved space for embeds and banners, overlays, `transform` animations, font fallbacks.
- Every third-party tag costs all three metrics and needs a named reason. Framework specifics: NEXTJS.md.

## Mobile

- Google indexes and ranks the mobile version, fetched by the smartphone crawler; content not reachable on mobile is not indexed (SOURCES: mobile-first-indexing, 2026-11-30).
- Prefer responsive design (one HTML, one URL). Dynamic serving needs `Vary: User-Agent`. Separate mobile URLs need the same status, one-to-one mapping, and canonical and alternate links per version.
- Mobile equals desktop in content, headings, title, description, robots meta and structured data. Tabs and accordions are fine; removed content is lost. Google does not click, swipe, type or scroll, so content and links that need them are not seen.
- robots.txt never blocks the CSS, JavaScript, images or API calls the mobile page needs.
- Phone width, as accessibility and UX rather than ranking: content that scrolls vertically reflows at 320 CSS px with no sideways scrolling (WCAG 2.2 Reflow, AA; maps, data tables and other 2-D content excepted); tap targets at least 24 by 24 CSS px or spaced so a 24 px circle touches no other target (Target Size Minimum, AA); text readable without zoom (our advice). The a11y gate's `wcag22aa` tag runs axe's `target-size` rule, which is off by default; its "needs review" results go to `incomplete`, which the gate does not read, and no axe rule checks reflow (SOURCES: axe-target-size, 2026-12-01).
- Viewport: `width=device-width` (adding `initial-scale=1` is fine). Never `user-scalable=no`: it blocks zoom, and text must resize to 200 percent; do not copy a framework example that sets it. Avoid a low `maximum-scale` too (our advice).
- The Mobile-Friendly Test, its API and the Mobile Usability report were retired 2023-12-01; no Google tool gives a mobile-friendly verdict. Check with Lighthouse, a real phone and the URL Inspection live test screenshot, framed as UX and accessibility (SOURCES: mobile-friendly-test-retired, 2026-11-30).
- No full-page interstitials for promotion or app installs; use a small banner. Legally required gates are exempt but must not redirect every URL to one gate page. On phones follow the Better Ads Standard.

## Page size

For Google Search, Googlebot fetches the first 2 MB of an HTML or other supported file (uncompressed, headers included) and the first 64 MB of a PDF; each CSS and JavaScript file is fetched separately under the same limit, and content past it is ignored. The 15 MB figure is the default for Google's other crawlers; where Googlebot's page contradicts itself, its body text says 2 MB (SOURCES: googlebot-html-size, 2026-11-30). Keep the HTML, inline state (serialized page data, framework JSON) included, and each JavaScript file well under 2 MB; crawl.mjs warns early (our advice).

## Accessibility overlap

Where the project runs axe in a browser (groundwork's accessibility gate does), it already enforces a non-empty title, a valid `lang`, image alternatives, link names and a viewport that allows zoom: do not repeat those in the SEO audit. The SEO audit adds unique titles and descriptions, descriptive link and alt text, canonical, robots, sitemap, structured data and first-HTML content. "Read more" and "click here" pass axe and WCAG in context but Google calls them too generic: list them as SEO findings. Keep a short manual list no engine decides: alt wording, link wording, text inside images, heading wording, reading order (our advice). Add every public page to the SEO route list and the accessibility route list (our advice).
