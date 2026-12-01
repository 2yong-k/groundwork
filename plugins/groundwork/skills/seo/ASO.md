# ASO

Organic App Store and Google Play search, and the web pages that link to an app; no paid store ads. Read it for a store release's asset check, any listing change, and app links. Intent method: KEYWORDS.md. Store rules change often: every limit carries its row.

## Fields and limits

One table per store, never one shared keyword list (our advice). Content rules are under Policy limits.

### App Store (per localization)

| Field | Limit |
|---|---|
| Name | 2 to 30 characters |
| Subtitle | up to 30 characters |
| Keyword field | up to 100 bytes; commas, no spaces; each term longer than two characters |
| Promotional text | 170 characters; changes without a submission; does not rank |
| Description | 4000 characters, plain text, required; Apple uses it for web search engine results |
| What's New | 4000 characters, required from the second version |
| Support URL | required; real contact data (legal address, email, telephone, as local law may require) |
| Privacy policy URL | required for iOS and macOS apps; a change ships with the next version |
| App privacy details | required for new apps and updates; include third-party SDKs; released with Publish |

Rows: (SOURCES: apple-name-subtitle, 2026-11-30), (SOURCES: apple-keyword-field, 2026-11-30), (SOURCES: apple-version-text, 2026-11-30), (SOURCES: apple-privacy-details, 2026-11-30).

- Bytes: a Hangul or other CJK character is usually 3 bytes in UTF-8, so about 33 fit (our advice). Apple does not spell this out; count the final string in App Store Connect.
- Repeat no word of the name, subtitle, company name or category in the keyword field: those are searched anyway.
- Apple does not say privacy details must match the privacy policy; keep them in step anyway (our advice).
- Localization: Apple says localized keywords are searchable in all countries or regions where the App Store supports that language; a new language copies screenshots, not description or keywords (SOURCES: apple-localization, 2026-11-30). Whether a storefront ranks on the keyword field of one of its additional languages is not documented by Apple; do not plan on it.

### Google Play (per language)

| Field | Limit |
|---|---|
| App name | 30 characters; full-width and half-width count the same |
| Short description | 80 characters |
| Full description | 4,000 characters |
| Contact | email required; website recommended |
| Privacy policy | linked on the listing and in the app, every app; public, SSL, no login, not a PDF, specific to the app |
| Data safety | every app; includes SDKs; must consistently match the privacy policy |

Rows: (SOURCES: play-title, 2026-11-30), (SOURCES: play-descriptions, 2026-11-30), (SOURCES: play-privacy-policy, 2026-11-30).

A Korean title still gets 30 characters.

## What each store indexes

| Store | Ranks on | Not a ranking input |
|---|---|---|
| App Store | text relevance (name, subtitle, keyword field, primary and secondary category) plus user behavior (downloads, ratings and reviews, more) | promotional text; the description is not named (an absence, not a denial) |
| Google Play | relevance from "metadata (for example, title, description, category) and other signals"; quality (including the listing); editorial value; ads | extra keywords in the short description: Google says they will not impact ranking |

Rows: (SOURCES: apple-search-ranking, 2026-11-30), (SOURCES: play-search-ranking, 2026-11-30). Weights are unpublished; never write that Google indexes the short description.

Extra pages that can rank:
- App Store custom product pages: up to 70, each with its own URL, screenshots, previews and promotional text; with keywords assigned (from the latest approved version) one can show in organic search, once approved and visible; a deep link (iOS 18) should be a universal link, no shortener (SOURCES: apple-cpp, 2026-11-30). One keyword set per page (our advice).
- App Store in-app events: 10 published, 15 approved; name 30, short description 50, long 120 characters; searchable directly; no prices or "#1" claims. Apple does not say event text changes app ranking (SOURCES: apple-in-app-events, 2026-11-30).
- Play custom store listings: up to 50, targeted by country, pre-registration, inactive users, a `listing=` URL or Play search keywords; no automatic translation (SOURCES: play-custom-listings, 2026-11-30).

## Assets

App Store:
- Screenshots: 1 to 10 per device size, JPEG or PNG without alpha; the iPhone with Dynamic Island (medium display) size is required, and the 13-inch iPad size if the app runs on iPad (SOURCES: apple-screenshots, 2026-11-30). The first one to three show in search results when there is no preview (SOURCES: apple-product-page, 2026-11-30), so they carry the main keyword's promise (our advice). Show the app in use, not title art, login or splash (2.3.3), with fictional account data (2.3.9).
- App previews: up to 3 per size and language, 15 to 30 s, H.264 or ProRes 422 (HQ), 500 MB, 30 fps; app screen captures only (2.3.4) (SOURCES: apple-previews, 2026-11-30). They autoplay muted (SOURCES: apple-product-page, 2026-11-30): lead with the message (our advice).
- iOS 27 adds a product page Header, a chosen image or video in search results, per-keyword assets on custom product pages and a reusable Asset Library; creative follows 2.3.14 (no specific pricing or unverifiable claims) (SOURCES: apple-ios27-assets, 2026-11-30).

Google Play (SOURCES: play-listing-assets, 2026-11-30):
- Icon 512 x 512, 32-bit PNG with alpha, up to 1024 KB. Feature graphic 1024 x 500, JPEG or 24-bit PNG, no alpha, required to publish.
- Phone screenshots 2 to 8, PNG or JPEG, up to 8 MB, each side 320 to 3,840 px; foldables 3 to 8. Tablets and Chromebooks: 4 or more at 1080 px or more make the app eligible for recommendation formats, not required to publish.
- Alt text of 140 characters or less per asset. Google says localize graphics "as appropriate"; one screenshot set per language when they carry text (our advice).

## Tests

| | App Store product page optimization | Play store listing experiments |
|---|---|---|
| Tests | icon, screenshots, previews | graphics; localized experiments also descriptions |
| Size | up to 3 treatments, one test at a time | one default graphics or up to five localized at a time; up to 2 variants |
| Length | up to 90 days | stops after 6 months |
| Result | confidence estimate of at least 90% | the creation page estimates time and acquisitions for a significant result |
| Notes | iOS 15 or later; alternate icons ship in the binary | |

Rows: (SOURCES: apple-ppo, 2026-11-30), (SOURCES: play-experiments, 2026-11-30).

Test conversion assets in the console, one asset per test, run to its estimate; ship a variant only when the console calls it better; text changes follow the cadence below (our advice).

## Ratings and reviews

Ratings and reviews show in App Store search results and can influence ranking; replies carry no personal data, spam or marketing (5.6.1).

App Store prompt (SOURCES: review-prompt-api, 2026-11-30):
- System API only: `AppStore.requestReview(in:)` (SwiftUI: the `requestReview` environment action); `SKStoreReviewController.requestReview(in:)` is deprecated since iOS 18; custom prompts are disallowed (5.6.1).
- At most three times in 365 days if not rated on this device; once rated, only with a new version after 365 days. Prompts can be turned off, so it may show nothing.
- Never on a button; ask after a successful task, not at launch. A "Rate us" button opens the product page URL with `action=write-review`.

Google Play:
- In-app review API: after real use; no question before or during the card, never cover it; an unpublished quota may show nothing; a button opens the listing instead (SOURCES: play-in-app-review, 2026-11-30).
- No rating manipulation: no reward for a high rating, forced pop-ups, paid or fake reviews, automated installs or ratings (SOURCES: play-ratings-policy, 2026-11-30).
- The Play Developer API returns only reviews created or modified in the last week: export on a schedule (SOURCES: play-reviews-api, 2026-11-30). Users' own words are keyword candidates and copy (our advice).

## Policy limits

App Review Guidelines (SOURCES: apple-review-guidelines, 2026-11-30):
- 2.3: metadata shows the real core experience, kept current; 2.3.1: name new features in Notes for Review.
- 2.3.7: no prices, trademarked terms, popular app names or terms not specific to the field in names, subtitles, screenshots or previews; Apple may modify inappropriate keywords. Keywords: no other app or company names, category names or the word "app".
- 2.3.8: assets fit a 4+ rating. 2.3.10: no other mobile platforms or alternative marketplaces, unless there is specific, approved interactive functionality, so no "also on Android".
- 2.3.5: Apple may change a category that is way off base.
- 4.2.2: not mainly marketing, a web clipping, an aggregator or a collection of links: a thin website wrapper risks rejection.

Google Play (SOURCES: play-metadata-policy, 2026-11-30):
- Title, icon, developer name: no emoji, emoticons or repeated special characters; no ALL CAPS unless the brand; nothing signalling rank ("#1"), price or promotion ("free"), or a Play program.
- Whole listing: no unattributed testimonials, no data comparison with other apps or brands, no word blocks or long word lists; repeated or irrelevant keywords can lead to suspension.
- Short description: no calls to action, "Best", "#1", "Sale", emoji, repeated punctuation or capitals for emphasis (SOURCES: play-listing-assets, 2026-11-30); never repeated in the full description.

## Keyword method and cadence (organic only)

Free store data:
- Apple has no search-term report. Source type "App Store search" (impressions, page views, downloads) includes ad traffic, so it is organic only without ads; data shows past a privacy threshold. Non-Safari taps on iOS count as app referrers (SOURCES: apple-analytics-sources, 2026-11-30).
- Play listing reports have a "Search term" dimension (rare terms fold into "Other"); "Google Play search" counts searches for the app's name or brand, so generic demand mostly does not show (our advice). This is inferred. Primary metrics are unique clicks from June 2026; CTR replaces conversion rate (SOURCES: play-listing-reports, 2026-11-30).
- The iTunes Search API (term, country, `entity=software`) allows about 20 calls a minute (SOURCES: itunes-search-api, 2026-11-30); its order is not documented as App Store rank: list competitors with it, confirm on a device (our advice).

Method (our advice):
1. Write 20 to 40 candidate phrases in the target language from the app's jobs and review words.
2. Search each in the target storefront; note suggestions and the top 10 (hypotheses: no store documents them as data).
3. Keep a phrase only if the top results are apps like this one and this app could honestly be one of them (intent, KEYWORDS.md).
4. Rank survivors by fit, and by the Play search-term report once it has data.
5. Place per store: Apple name, subtitle and keyword field with no word repeated across them; Play title and descriptions as natural sentences. Never a competitor's name or a trademark.
6. No store documents how it matches Korean or other CJK words: test in that storefront.

Cadence:
- Apple: name, subtitle and keywords change with a new version through App Review (SOURCES: apple-version-text, 2026-11-30). Apple states no limit on change frequency and no time for rank to settle.
- Play: listing changes are reviewed, "a few hours or up to seven days (or longer in exceptional cases)"; Google suggests a buffer of at least a week; managed publishing holds them until published (SOURCES: play-review-time, 2026-11-30).

Rules (our advice):
- Listing changes are not over-the-air updates: plan them with a release.
- Per store and locale change one group at a time: search text or conversion assets (icon, screenshots), never both.
- Once live, wait two full weeks, then compare whole weeks with the two before: Apple "App Store search" impressions and page views; Play search-term and "Google Play explore" visitors. Impressions read ranking, page view to download reads conversion.
- Log each change (date, store, locale, field, old and new text, hypothesis, read date, result); never stack changes while one is pending; leave the app name alone for small gains.
- Measure in the store consoles; no analytics or ASO SDK for listing work.

## ONE store and Galaxy Store

Regional and volatile: Android apps aimed at Korea only.

- Scope: a 2025 Korean government survey of developers (press report) gives developer revenue by store as Google Play 65.3%, App Store 26.5%, ONE store 5.1%, Galaxy Store 3.1%: revenue, not installs (SOURCES: korea-store-share, 2026-11-30). Play is the Android store that matters; ONE store suits games and Korean consumer apps that have the assets; Galaxy Store is optional (our advice).
- ONE store: title 50 characters, one-line description 100, description 1,300, keywords 1 to 10 (no infringing, spam or sexual terms), icon 512 x 512, feature graphic 1024 x 578, 2 to 8 screenshots. Enter the Play package name: the docs say it improves search accuracy (SOURCES: one-store, 2026-11-30). The docs do not say which fields are indexed or whether text edits are reviewed: plan for a review wait (our advice).
- Galaxy Store: Samsung's guide (2021) calls the title the most important search input; tags are optional and used for search; English is the default when selling in several countries; pre-review takes about 1 business day, then 2 to 4 more after going live. Field limits sit in the sign-in-only Seller Portal: the user reads them there (SOURCES: galaxy-store, 2026-11-30).

Checklist (our advice): decide scope; reuse the Play listing's Korean copy, trimmed; enter the Play package name; no trademarks or spam in keywords and tags; plan review waits; re-check Galaxy Store limits.

## Linking app and web

Content that should rank in web search must exist as public web pages that link to the app; Google says the Google Search app for Android no longer uses content indexed through Firebase App Indexing and points to App Links.

Every native app needs a small site (our advice): a landing page, a privacy policy page (public HTML, no sign-in, not a PDF) and a support page with real contact data, for both stores' URL fields.

Universal Links (iOS):
- `https://example.com/.well-known/apple-app-site-association`: no extension, HTTPS with a valid certificate, no redirects, on every host in the `applinks:` entitlement (SOURCES: universal-links, 2026-11-30). A non-default port fails (`applinks:example.com:8080`).
- `applinks.details[].appIDs` as `<Application Identifier Prefix>.<Bundle Identifier>`; `components` match path, query and fragment; `exclude: true` keeps a path in the browser.
- Since iOS 14 Apple's CDN fetches the file within 24 hours of install and devices re-check about weekly. No CDN invalidation; answer every IP address and user agent (a 403 or 404 fails silently); `?mode=developer` bypasses the CDN for a private test server; a Safari tap on the same domain stays in Safari, so "open in app" links use another subdomain with its own file (SOURCES: universal-links-debug, 2026-11-30). Fix the in-app path prefix up front (our advice).
- Content type: current Apple docs are silent; archived Apple guidance quoted on Apple's forums (secondary) accepts unsigned `application/json` for iOS 9 or later (SOURCES: aasa-content-type, 2026-11-30). Set exactly `application/json`, no `; charset` suffix (our advice).

App Links (Android):
- `https://example.com/.well-known/assetlinks.json` as `application/json`, HTTPS, no 301 or 302, on every manifest host (a bare-to-`www` redirect breaks the bare host); `android:autoVerify="true"`; `package_name` and `sha256_cert_fingerprints`, with the Play signing key's fingerprint under Play App Signing, not the upload key's (SOURCES: app-links, 2026-11-30).
- Android 15 and later re-verify in the background, so a change can take up to seven days; Android 14 and lower read the file at install or update; on Android 11 and lower every host must verify (SOURCES: app-links-verify, 2026-11-30).

Both files (our advice):
- Generate them at run time per environment (one build serves staging and production); production lists only production apps.
- Exempt `/.well-known/` from redirects and sign-in gates, staging included.
- Check each host: first that robots.txt does not disallow `/.well-known/` (crawl.mjs obeys robots.txt and does not fetch a disallowed path), then `node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/.well-known/assetlinks.json --max 1 --json <file>`; in the JSON the page needs `status` 200, an empty `chain` and `contentType` `application/json`. Repeat for the Apple file.

Smart App Banner (iOS Safari): `<meta name="apple-itunes-app" content="app-id=<AppStoreID>, app-argument=<url>">` in the `head` of each page that shows it. Button View, then Open; a closed banner stays closed; none in frames. Apple says campaign and provider tokens can be added (provider token only from App Store Connect; meta syntax undocumented) (SOURCES: smart-app-banner, 2026-11-30). No session tokens or wallet, order or account IDs in `app-argument`: page source is public (our advice).

Store badges: plain links. Apple: a campaign link from App Store Connect, `pt` (provider token, never made by hand) and `ct` (campaign name, up to 30 characters); data after 24 hours, threshold 5 (SOURCES: apple-campaign-links, 2026-11-30). Play: `listing=` plus `utm_source` and `utm_campaign`. No shortener, badge images hosted locally, no deep-link script on the site (our advice).

Firebase Dynamic Links shut down on 25 August 2025; Google's FAQ says clicked links return HTTP 404 and the APIs 400 or 403 (SOURCES: firebase-dynamic-links, 2026-11-30). Never create them; use Universal Links and App Links, or a third-party provider Google names but has not vetted.

App landing page markup: `SoftwareApplication` (or `MobileApplication`, `WebApplication`) needs `name`, `offers.price` (0 when free) and `aggregateRating` or `review`; `applicationCategory` and `operatingSystem` are recommended; `VideoGame` alone gets no rich result, so co-type it (SOURCES: software-app-markup, 2026-11-30). No real user ratings, no eligibility: never invent one (review rules: PAGES.md).
