# Measurement

Visibility (the engines' webmaster tools) and conversions (the product's own events) are two ledgers (our advice). Prefer measurement with no page script; pages that handle money or sign-in carry no analytics.

## Search Console

Metrics (SOURCES: gsc-metrics, 2026-11-30):

- Impression: a link to the site was seen, or potentially seen, in Search, Discover or News, even when not scrolled into view, so impressions overstate real views. Only for this site: not market demand.
- Click: a click on a result that leads to the site. CTR: clicks divided by impressions.
- Position: 1 is the topmost; averaged over impressions, using the site's topmost link when several show. Compare one query or one page over time, never the site-wide average alone (our advice).
- Search types web (text and multimodal), image, video, news; data is attributed to the canonical URL.

Limits:

- Rare (anonymized) queries count in chart totals but are left out of the query table, and a query filter drops them from totals too; a table that sums below the chart is expected. The interface exports at most 1,000 rows; the API returns up to 50,000 rows per day per site per search type, 25,000 per request paged with `startRow`; the BigQuery bulk export needs a Google Cloud project with billing and also omits anonymized queries (SOURCES: gsc-query-data, 2026-11-30).
- Data is kept 16 months; days are Pacific Time (the 24-hour view is local time); the most recent periods can include preliminary data, and settled data normally appears within 2-3 days (SOURCES: gsc-retention, 2026-11-30). A scheduled job reads finalized days only.
- The API's branded-query grouping (added 2026-11-16, eligible properties only) separates "brand demand fell" from "search visibility fell" (SOURCES: gsc-branded-queries, 2026-11-30).

Search Console needs no script on the site, so it fits any CSP and every page; only verification touches DNS, a file or a meta tag (LAUNCH.md). Rankings come from here and from Bing, never from scraping results (KEYWORDS.md). Bing Webmaster Tools keeps its own data, up to 16 months (SOURCES: bing-webmaster-tools, 2026-11-30); Naver's report has its own scope and window (KOREA.md). Core Web Vitals: PAGES.md. A traffic drop: INDEXING.md.

## Visibility is not conversion

- Compare Search Console clicks with analytics sessions over the same period and expect different numbers: Google names tag setup, users refusing tracking, time zone, attribution, canonical URLs, non-HTML pages, bot traffic and reporting lag.
- Linking GA4 to Search Console gives queries with Search Console metrics only and landing pages with both, so a conversion ties to a landing page, never to a query; linking needs the Editor role in Analytics and verified ownership in Search Console (SOURCES: gsc-analytics-link, 2026-11-30).
- GA4's Organic Search channel is non-ad links in search results, now including links in AI Overviews and AI Mode (SOURCES: ai-referrers, 2026-11-30). Read a channel as which channel got credit, not as cause (our advice).
- Report per landing page: indexable URLs, impressions, clicks, CTR, position, then key events, with the date range, data lag and property (our advice).
- Google warns against pop-ups that stop people reading: answer first, then the call to action (our advice).

## Conversion events

- Say "key event": GA4 calls the actions that matter key events, and "conversion" now means a key event shared with Google Ads; Google's help gives no date for the rename (SOURCES: ga4-key-events, 2026-11-30).
- One named key event per row of the page map (KEYWORDS.md). Use Google's recommended event where one fits, with its parameters (`generate_lead`: a submitted form). Custom event names are case sensitive, avoid reserved names and prefixes, and run at most 40 characters, with up to 25 parameters per event (SOURCES: ga4-event-limits, 2026-11-30). A funnel can be (our advice):

```text
guide_view -> tool_view -> tool_complete -> detail_view -> request_click -> generate_lead
```

- No personal data in events, URLs, page titles or parameters: Google's Analytics policy requires URL paths and parameters free of PII, and URLs and titles are collected by default (SOURCES: ga4-pii-policy, 2026-11-30). Keep a short allow-list of event names and parameters (our advice).
- Count an outcome on the server where it completes (a request stored, an order accepted), not in the page (our advice). The GA4 Measurement Protocol takes server events with an API secret: at most 25 events per request, 25 parameters per event, a payload under 130 kB, events backdated up to 72 hours (SOURCES: ga4-measurement-protocol, 2026-11-30). It adds to the browser tag, not replaces it; read Google's web example before writing code.
- UTM tags go only on links placed outside the site (e-mail, ads, posts, partner pages, store listings). Values are case sensitive, so use one lowercase scheme; a new campaign value mid-visit does not start a new GA4 session. Do not tag links inside the site; track internal promotions with event parameters (our advice). A tagged URL's canonical points to the clean URL; a test requests a public route with `?utm_source=example` and expects 200 and that canonical. UTM counts are a floor: anyone can copy a tagged link (our advice).

## Consent

Not legal advice: state what the source says with its date; the owner and their counsel decide per market (our advice).

- EEA: Google's EU user consent policy covers end users in the EEA, the UK and Switzerland; sites using Google tags for measurement, ad personalization or remarketing must get their consent and pass the signals to Google (SOURCES: eea-consent, 2026-11-30). Consent mode v2 adds `ad_user_data` and `ad_personalization` to `ad_storage` and `analytics_storage`, and the defaults are set before any tag sends data ("The order of the code here is vital") (SOURCES: consent-mode, 2026-11-30).
- Audience measurement is not exempt from cookie consent by default. France's CNIL exempts it only when trackers produce anonymous statistics for the publisher alone, with no cross-referencing, no non-anonymous data to third parties and no tracking across sites; tracker life 13 months, data kept up to 25 months; CNIL offers a self-assessment tool (SOURCES: cnil-audience-measurement, 2026-11-30). Other EEA regulators may differ (our advice).
- A vendor's "no banner needed" is the vendor's view, not a ruling; Umami itself says it depends on the other services used and the rules that apply. Check the local rule and still name the tool in the privacy policy, with what it collects, cookies or storage, retention and opt-out (our advice).
- Korea: the Personal Information Protection Act, Article 30(1)(7) (official English text, Act No. 21445, 2026-03-10), requires the privacy policy to state the "installation and operation of an automatic collection tool for personal information, including Internet access data files, and the denial thereof (if applicable)" (SOURCES: pipa-art-30, 2026-11-30). Say only that: disclose analytics tools and what they collect, and check the regulator's current guidance; state no Korean analytics-consent rule.

## Analytics under a strict CSP

Choose in this order (our advice):

1. No page script: webmaster tools, server or CDN logs, server-side events. Fits any CSP and money pages.
2. A same-origin tracker, bundled or self-hosted and sending to the site's origin, so `script-src 'self'` and `connect-src 'self'` hold; only where the project allows analytics, never on money or sign-in pages.
3. A third-party script, only when the project's CSP names its hosts on purpose; never on money or sign-in pages.

Logs and edge analytics need no browser script and ad blockers cannot hide requests from them. They count requests, bots (INDEXING.md) and prerenders included, so read them as a ceiling, compare trends, and expect no on-page events (our advice).

- Plausible: the npm tracker is bundled into the app and its `endpoint` option sets where events go; point it at a path on the site's origin proxied to Plausible and the page needs no Plausible origin (SOURCES: plausible-tracker, 2026-11-30). Then `'self'` should be enough, though Plausible's docs say nothing about CSP; its required `domain` comes from a run-time value when one build serves staging and production (our advice).
- Umami: self-hosted; its tracker sends data to wherever the script is served unless `data-host-url` says otherwise, so script and endpoint on the site's origin keep `'self'` (SOURCES: umami-tracker, 2026-11-30).
- Cloudflare Web Analytics: needs `https://static.cloudflareinsights.com/beacon.min.js` in `script-src`, an outside host, and `cloudflareinsights.com` in `connect-src` when installed by hand; ad blockers block the beacon, while edge analytics (paid plans) count every request (SOURCES: cloudflare-web-analytics, 2026-11-30).
- Google Analytics or Tag Manager: `https://www.googletagmanager.com` in `script-src-elem`, Google's analytics hosts in `img-src` and `connect-src` (each country domain listed separately), a nonce on inline snippets rather than `'unsafe-inline'`, and `'unsafe-eval'` for Tag Manager custom JavaScript variables (SOURCES: ga4-csp, 2026-11-30). Third-party code: only where the CSP names these hosts on purpose, and never to verify Search Console.
- Real-user Core Web Vitals: bundle Google's `web-vitals` library, send with `navigator.sendBeacon` when the page becomes hidden (not on `unload`) to a same-origin endpoint, off money pages. CrUX counts only opted-in Chrome users on desktop and Android, so iOS and Safari users are only in own field data (SOURCES: crux-methodology, 2026-11-30).

## AI referrals

Report three lines, never summed, with no click-through rate across them (different denominators); conversions attach only to line 3 (our advice):

1. **Google AI visibility.** Search Console's Generative AI performance report, rolled out to all sites as of 2026-08-31: impressions only, for AI Overviews and AI Mode together, by page, country, device and date, with a Web text-based versus multimodal filter; missing when a site has too few impressions or has excluded itself (SOURCES: gsc-genai-report, 2026-11-30). Clicks come from the Performance report (Web search type), which also counts AI Overviews and AI Mode: a click on an external link in AI Mode is a click, a follow-up question a new query. Never say AI features appear only in one of the two reports. In GA4 those clicks are Organic Search.
2. **Microsoft AI visibility.** Bing Webmaster Tools' AI Performance report (public preview since 2026-02-10): total citations, average cited pages, sampled grounding queries and page-level citations across Copilot, AI summaries in Bing and select partners. Citations, not clicks or ranking (SOURCES: bing-ai-performance, 2026-11-30).
3. **AI referral visits**, labelled a floor. A referrer is only the origin, and only when the source page allows it; apps, in-app browsers and copied links send none and land in Direct. GA4's default AI Assistant channel (medium `ai-assistant`) covers assistants Google recognises and does not publish its list (SOURCES: ai-referrers, 2026-11-30). To catch more, copy the default channel group and add a custom channel matching assistant hosts by Source regex, placed above Referral, since a session joins the first channel that matches (SOURCES: ga4-custom-channels, 2026-11-30). Without analytics, record at the server, CDN or Next.js `proxy.ts` only the referrer host and `utm_source` of each HTML landing request, and classify them with the same list (our advice). Hosts to start from, re-checked quarterly (our advice): `chatgpt.com`, `chat.openai.com`, `perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com`, `claude.ai`.

An AI crawler or user-triggered fetcher in the logs (AI-SEARCH.md lists the tokens) shows the assistant read the page, not that a person came: keep those hits out of visits (our advice). Mark 2026-10-08 to 2026-10-15 in trend reports: inline links in ChatGPT answers then arrived without referrer or campaign tag and counted as Direct (SOURCES: chatgpt-referral-gap, 2026-11-30).
