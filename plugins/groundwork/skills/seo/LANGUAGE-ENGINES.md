# Engines by language

Read this when the service languages (P5's languages in a groundwork project, or the one language the site is in) include Chinese, Russian, Turkish, Belarusian, Kazakh, Uzbek, Kyrgyz, Tajik, Czech, Vietnamese or Japanese. Korean has its own file: KOREA.md.

The rule (our advice): a language whose readers rely on a local engine gets that engine treated like Google and Bing: registered, verified, given the sitemap, and used for keyword research. An engine is a target where it carries about a tenth or more of search referrals in the main country of that language, and optional where it carries less but still a visible part. Shares move month to month and measure a country, not a language, so this file quotes none; a user who wants one gets it with its source and month.

## Which engines

Match each service language by its BCP 47 primary subtag; Chinese goes by script, or by region when no script is given (`zh-SG` Simplified, `zh-MO` Traditional).

| Language | Codes | Target | Optional |
|---|---|---|---|
| Korean | `ko` | Naver (KOREA.md) | Daum (KOREA.md) |
| Simplified Chinese | `zh-Hans`, `zh-CN`, `zh-SG`, `zh` | Baidu, once the owner accepts its preconditions | 360 |
| Russian | `ru` | Yandex | - |
| Turkish | `tr` | Yandex | - |
| Belarusian, Kazakh, Uzbek, Kyrgyz, Tajik | `be`, `kk`, `uz`, `ky`, `tg` | Yandex | - |
| Czech | `cs` | Seznam | - |
| Vietnamese | `vi` | - | Coc Coc, nothing to register |
| Japanese | `ja` | nothing extra | - |
| Traditional Chinese | `zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO` | nothing extra | - |

Every other language gets Google and Bing only. In a groundwork project the search-visibility ADR records which engines were taken, and for Baidu the preconditions accepted or the skip; a change goes through a new ADR (our advice).

## Nothing extra

- **Japanese.** Yahoo! JAPAN search runs on Google's search technology, supplied by a contract that runs to 2027-03-31 (SOURCES: yahoojp-google, 2026-12-01), so Google covers it. After that date, check what Yahoo! JAPAN runs on before saying so (our advice).
- **Traditional Chinese.** Yahoo Taiwan search is powered by Bing, and Yahoo tells owners to submit through Bing Webmaster Tools; new content may take 6 to 8 weeks or more to appear (SOURCES: yahoo-tw-bing, 2026-12-01). Baidu is not a target for Traditional Chinese (our advice).

## The same for every target engine

- Register production only, on the canonical host (our advice).
- Verify by the engine's meta tag or file, never by its analytics script (Yandex Metrica, Baidu Tongji) or any page script (our advice). In a groundwork project the tag goes in `VERIFICATION_META` in `src/seo/site.ts`, which prints it in the root layout's static head and which the search check reads; a file goes in `public/` unchanged. Leave the tag or file in place for good (our advice); the engine sections below say which ones check again.
- robots.txt: the scaffold's `*` group lets every engine in, and the search check fails a `Disallow: /` group for `yandex`, `baiduspider`, `seznambot` or `daum`. A group named for one crawler replaces `*` for that crawler, so copy every `*` rule into it (our advice).
- Sitemaps: keep the absolute `Sitemap:` line in robots.txt; Seznam and Coc Coc find sitemaps only there.
- Main content, title, description and links in the server HTML; client-rendered content is read late or not at all by these engines (our advice).
- IndexNow reaches Bing, Yandex, Seznam and Naver with one submission (SOURCES: indexnow-engines, 2026-11-30); Baidu, 360, Daum and Coc Coc are not on that list. How: LAUNCH.md.
- Bot checks: reverse DNS then forward DNS, as in INDEXING.md "Logs and bot verification", with each engine's host names below.

## Baidu (Simplified Chinese)

Preconditions: state them before recommending Baidu, and record in the ADR either the owner's acceptance or an explicit skip with the reason (our advice).

- **Account.** Baidu Search Resource Platform needs a Baidu account, which may need a mainland phone number; Baidu documents nothing on numbers from elsewhere, so the owner tries the sign-up page first.
- **Hosting.** Baidu's 2017 notice says Chinese-language sites on servers abroad will show display problems in Baidu search (SOURCES: baidu-foreign-host, 2026-12-01). It does not say how large the effect is; where to host stays the owner's decision (our advice).
- **Mobile.** Baidu calls linking the site to an entity registered on Baijiahao, its content platform, a necessary step for mobile results; the link cannot be undone for 7 days (SOURCES: baidu-site-entity, 2026-12-01). What Baijiahao registration asks for: read it on Baidu's screen.

Setup:

- **Verify** by a tag in the home page head or a file at the web root; Baidu's error table also names a DNS CNAME check. Copy the tag, file name or CNAME exactly as Baidu's screen shows it. Verification fails on a redirect to another domain, too many redirects, or a block of Baidu's user agent or IP; keep the tag or file, since Baidu checks it again (SOURCES: baidu-verify-methods, 2026-12-01).
- **Sitemaps** go in through the tool: TXT or XML, at most 50,000 URLs and under 10 MB per file, UTF-8 (SOURCES: baidu-sitemap-limits, 2026-12-01). Each `<loc>` is at most 256 bytes; a percent-encoded Chinese character takes 9 bytes, so a long Chinese slug passes the limit: keep slugs short (our advice). Baidu does not process sitemap index files, so submit each child file on its own (SOURCES: baidu-sitemap-notices, 2026-12-01).
- **ICP filing.** A site without one may submit one sitemap file a day (SOURCES: baidu-sitemap-notices, 2026-12-01).
- **Push API.** Baidu's own URL submission: a POST to `data.zz.baidu.com` with the site's token, up to 2,000 URLs a call, within a per-site quota (SOURCES: baidu-sitemap-limits, 2026-12-01). The token is a secret: send it from the server in production only, never from a page script, and only for new or changed URLs (our advice).
- **robots.txt tokens:** `Baiduspider` (web and mobile), `Baiduspider-image`, `Baiduspider-video`, `Baiduspider-news`; a real Baidu crawler resolves to a host under `.baidu.com` or `.baidu.jp` (SOURCES: baiduspider-tokens, 2026-12-01). Keep CSS, scripts and images open to it (our advice).
- **Non-production:** no Baidu page we read documents a `noindex` rule, so keep non-production hosts behind authentication, not only behind a noindex header (our advice).
- **Keywords.** Traffic and Keywords, in the tool for a verified site, shows impressions, clicks, click rate and average position for up to 50,000 keywords and 50,000 pages, about 5 hours behind (SOURCES: baidu-traffic-keywords, 2026-12-01). Baidu Index (relative interest) and the keyword planner inside a Baidu ads account show a login; read each number's label in the tool, since volume may be daily or weekly (our advice).

### 360 Search (optional)

360 verifies by a meta tag named `360-site-verification` in the home page head, live within 6 hours of getting the code, or by a file or a CNAME (SOURCES: so360-verify-meta, 2026-12-01). Copy the code from 360's screen; a home page that redirects should use the file or CNAME (our advice).

## Yandex (Russian, Turkish, Belarusian, Kazakh, Uzbek, Kyrgyz, Tajik)

- **Account.** Yandex Webmaster signs in with a Yandex ID; a phone number is optional (SOURCES: yandex-id-phone, 2026-12-01).
- **Verify** by an HTML file at the root holding only the code (Yandex recommends it), a `yandex-verification` meta tag in the home page head, or a DNS TXT record. It can take up to 24 hours, Yandex checks again regularly and drops the right when the file or tag is gone, and the www and bare hosts are separate sites (SOURCES: yandex-verify-methods, 2026-12-01).
- **Languages.** Yandex indexes pages in Russian, Ukrainian and Belarusian automatically, and English, German and French ones if users are likely to want them (SOURCES: yandex-foreign-domain, 2026-12-01); that page names no other language, and `YandexComBot` indexes pages in languages other than Russian (SOURCES: yandex-bots, 2026-12-01).
- **Sitemaps:** the robots.txt `Sitemap:` line or the Webmaster sitemap page; read within 2 weeks (SOURCES: yandex-sitemap-submit, 2026-12-01). XML or TXT, 50,000 URLs and 50 MB uncompressed per file, index files accepted, own-host URLs only, no RSS or Atom (SOURCES: yandex-sitemap-limits, 2026-12-01). Language versions go in page markup, not in the sitemap (SOURCES: yandex-locale-pages, 2026-11-30).
- **Recrawl:** the Webmaster reindex page has a daily per-host quota shown only in the tool; do not send robots.txt, sitemaps or `favicon.ico` there (SOURCES: yandex-reindex-quota, 2026-12-01). IndexNow reaches Yandex too.
- **Crawlers:** `YandexBot/3.0` is the main robot, `YandexComBot` indexes pages in languages other than Russian, and a robots.txt group for `YandexAdditionalBot` keeps pages out of Yandex's AI answers; a real Yandex crawler resolves to a host under `yandex.ru`, `yandex.net` or `yandex.com` (SOURCES: yandex-bots, 2026-12-01). The AI answer choice follows the project's AI policy (AI-SEARCH.md).
- **Keywords.** Wordstat needs a Yandex ID login and counts Yandex queries that contain the phrase, with history, regions, top queries and CSV export (SOURCES: yandex-wordstat, 2026-12-01). Outside the CIS it can show a CAPTCHA that only slowing down clears, and its API needs approval from Yandex Direct support (SOURCES: yandex-wordstat-abroad, 2026-12-01).

## Seznam (Czech)

- **Verify** in Seznam Webmaster (Beta, a Seznam account) by a `seznam-wmt` meta tag in the home page head or a root file named like `seznam-wmt-<code>.txt`; there is no DNS method, a tag added by script is not supported, and http and https are verified apart (SOURCES: seznam-webmaster-verify, 2026-12-01). Keep the tag or file after verifying (our advice).
- **Sitemaps:** no submit form; Seznam reads the robots.txt `Sitemap:` lines (absolute URLs, up to 100), 50,000 URLs or 50 MB per file, one host per file, and a sitemap made by the server must answer `application/xml` (SOURCES: seznam-sitemap, 2026-12-01). The scaffold's search check holds the sitemap index to that type.
- **Crawler:** robots.txt token `SeznamBot`; a real one resolves to a `fulltextrobot-` host under `seznam.cz` (SOURCES: seznambot-token, 2026-12-01).
- **Submit:** IndexNow at Seznam's endpoint is a hint; Seznam Webmaster's own API guarantees adding up to 500 URLs a day (SOURCES: seznam-indexnow, 2026-12-01).
- **Keywords:** the Sklik keyword proposal tool, behind a login, gives monthly searches over 12 months, trend and competition (SOURCES: sklik-keyword-tool, 2026-12-01).

## Coc Coc (Vietnamese, optional)

- No webmaster console or verification was found: a one-URL submit form on its help page, and sitemaps only through the robots.txt `Sitemap:` line; its documentation is dated 2022-07-15 (SOURCES: coccoc-submit, 2026-12-01). The scaffold's robots route already writes that line.
- robots.txt token `coccocbot` covers every Coc Coc robot, `coccocbot-web` is the main one; a real one resolves under `coccoc.com` (SOURCES: coccocbot-tokens, 2026-12-01).
- No Coc Coc keyword tool was found: use Google's tools with Vietnam as the location (our advice).
