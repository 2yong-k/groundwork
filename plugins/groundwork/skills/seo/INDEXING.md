# Indexing

Use when a page or site is missing from search, traffic dropped, the daily check failed (production noindex, robots.txt or a sitemap not 200, a new manual action or security issue), an unknown owner appeared, or a hack is suspected. The user pastes what the webmaster tools show.

## Diagnosis flow

### A failed daily check

| Signal | Do first |
|---|---|
| Production sends noindex | Find the source: the `X-Robots-Tag` header (proxy, host, run-time environment value) or the robots meta tag; fix the environment decision, redeploy, check each page type with `--compare-ua`, then request indexing for key pages |
| robots.txt not 200 | Restore 200 now. On a 5xx Google stops crawling, then uses its last good copy; a 4xx means "no rules", which lifts every Disallow (SOURCES: robots-5xx, 2026-11-30). Naver reads a 5xx as disallow-all (SOURCES: naver-robots, 2026-11-30) |
| A sitemap not 200 | Fix the route, check that a cache is not serving an old or empty copy, resubmit in the Sitemaps report |
| New manual action | "Manual actions" below |
| New security issue, unknown owner | "Security issues and hacked sites" below |

Confirm a fix: `node "${CLAUDE_SKILL_DIR}/crawl.mjs" https://example.com/robots.txt --max 1 --json <file>`; in the JSON, `robots.status` is 200.

### Missing or dropped: the five questions

As in LAUNCH.md; stop at the first "no":

0. The property is verified and the site is live on its final host.
1. **Responds:** Crawl Stats host status (robots.txt fetch, DNS, server connectivity; root-level properties only) (SOURCES: gsc-crawl-stats, 2026-11-30). 5xx and 429 slow Google's crawl of the whole host, and indexed URLs drop if the errors persist. For a short shutdown of 1-2 days answer 503 with `Retry-After`, never a 503 on robots.txt. Blocked bots: "Logs and bot verification".
2. **Readable:** URL Inspection live test (blocked, noindex, status, rendered HTML) next to `node "${CLAUDE_SKILL_DIR}/crawl.mjs" <url> --max 1 --compare-ua`; on streamed Next.js pages the live test can differ from Googlebot (LAUNCH.md "URL Inspection on streamed pages").
3. **Findable:** in a sitemap and linked from an indexed page. "URL is unknown to Google" means Google has not seen it: live test, fix, request indexing, add links and a sitemap entry.
4. **Worth indexing:** its Page indexing status (next section), then the Manual actions and Security issues reports.
5. **Effective:** performance data; MEASUREMENT.md.

Then fix, Validate fix or request indexing, and wait. A URL absent from the Page indexing report is unknown, unreachable (login), noindexed or dropped; URL Inspection tells which.

### Tools and their limits

- **URL Inspection:** the indexed view is what Google holds; the live test cannot predict the canonical; request indexing works only when the live test says indexable, needs an owner or full user and has a daily limit; repeating it does not help (SOURCES: url-inspection-tool, 2026-11-30). Crawling takes a few days to a few weeks. Re-request only after an important change (our advice).
- **URL Inspection API:** the indexed version only, 2,000 queries a day and 600 a minute per property (SOURCES: url-inspection-api, 2026-11-30). Run it in a scheduled job on one URL per template to catch markup or canonical drift, never as a deploy gate or per-PR check, since it needs an OAuth secret (our advice). Retired rich result types vanish from it, so take the expected list from PAGES.md.
- **Indexing API:** only pages with JobPosting or a livestream BroadcastEvent; misuse can cost access (SOURCES: indexing-api-scope, 2026-11-30).
- **Removals tool:** hides a URL for about six months and does not stop crawling; for good, return 404 or 410, password-protect, or noindex; "Clear snippet in search" clears a stale snippet (SOURCES: gsc-removals, 2026-11-30). A noindex works only after the next crawl, which can take months on a rarely visited page.

### Traffic drop

1. Read Search Console's Data anomalies page (logging errors, reporting changes) and the Search Status Dashboard before blaming the site (SOURCES: gsc-data-anomalies, 2026-11-30) (SOURCES: search-status-dashboard, 2026-11-30).
2. Set the Performance range to 16 months (SOURCES: gsc-retention, 2026-11-30); compare the last 3 months with the period before and with last year; check every tab (query, page, country, device, search appearance) and each search type; then Page indexing for a site-wide drop or URL Inspection for a page group.
3. During a core update, wait until the rollout ends plus at least a full week, then compare that week with the week before the rollout; a small drop (such as position 2 to 4) needs no drastic action; deleting content is a last resort; recovery can take months or the next core update (SOURCES: core-update-guidance, 2026-11-30).
4. The helpful content system became part of core ranking in March 2024: never plan a "helpful content recovery" (SOURCES: helpful-content-core, 2026-11-30).

## Page indexing statuses

Indexed and not indexed, each with a reason and a Source (Website or Google); example lists stop at 1,000 URLs; "Validate fix" takes about two weeks; an issue stays listed until 90 days after its last instance (SOURCES: gsc-page-indexing, 2026-12-01). Not indexed is often fine, and a crawl count never equals an index count.

| Status | Meaning | Fix |
|---|---|---|
| Server error (5xx) | Failed or timed out | Crawl Stats host status, firewall or DoS rules, load |
| Redirect error | Chain too long, loop, URL too long, empty URL | Point straight at the final URL (our advice) |
| URL blocked by robots.txt | Not crawled; can still be "Indexed, though blocked by robots.txt" when linked | To keep it out: remove the block, use noindex |
| URL marked 'noindex' | Google read the noindex | Wanted: remove tag or header. Leaving: keep it crawlable until it drops |
| Soft 404 | 200 with a not-found or near-empty page (missing include, broken database, empty search, unloaded JavaScript) | Real 404 or 410, a redirect to an equivalent, or the content back |
| Not found (404) | Gone | Fine if gone; 301 if moved; fix only 404s you link to or list; never robots-block removed URLs |
| 401, 403 | Googlebot refused; it never sends credentials | Allow it, or accept the page stays out |
| Blocked due to other 4xx | Another client error | Answer 200, or a real 404 or 410 (our advice) |
| Crawled - currently not indexed | Fetched, not stored; common | Key pages: URL Inspection, then thin or duplicate content and weak internal links (our advice) |
| Discovered - currently not indexed | Known; crawl rescheduled, often to spare the server | Server speed and errors in Crawl Stats, a smaller URL space, internal links (our advice) |
| Alternate page with proper canonical tag | Working | Nothing |
| Duplicate without user-selected canonical | Working as intended: Google serves another URL | Make the content differ substantially, or consolidate |
| Duplicate, Google chose different canonical than user | Google judged it a duplicate of another URL than the declared one | Inspect the Google-selected canonical; fix the content or consolidate, never force the canonical |
| Page with redirect | Only the target can be indexed | Nothing if meant; the live test follows redirects silently |
| Page indexed without content | Cloaking or an unreadable format | The same readable HTML for every client (our advice) |

A cluster may stay merged up to two weeks after a fix. Pages differing only by a swapped city or name are a common cause (our advice). Many data-made URLs in the two "currently not indexed" statuses call for a value review against CONTENT.md's publish rule (our advice).

## Bing Webmaster Tools

- Verify by import from Search Console, Domain Connect, XML file, meta tag or DNS record. Tools: Search Performance (up to 16 months), URL Inspection, Sitemaps, Site Scan (broken links, duplicate tags, missing metadata), Robots.txt Tester, Crawl Control, IndexNow (SOURCES: bing-webmaster-tools, 2026-11-30).
- Bing warns owners of heavy crawl problems in its Message Center; email is opt-in on the profile page (SOURCES: bing-crawl-alerts, 2026-11-30). Site Scan runs on demand only.
- Bing's training and grounding preferences govern use, not crawling, and are read only after a crawl; an Allow does not override a robots.txt block of Bingbot; IndexNow can prompt a recrawl but promises none (SOURCES: bing-ai-preferences, 2026-11-30). More: AI-SEARCH.md.

## Naver Search Advisor and Daum

For a service in Korean; registration, reports and Naver's search blocks: KOREA.md; other languages' local engines: LANGUAGE-ENGINES.md. For diagnosis:

- Registration is per host and fails behind a firewall, a JavaScript or meta-refresh redirect, a frame or a damaged file. Naver drops pages with a noindex meta tag, skips sitemap links that are relative or on another host, and collects no links from nofollow pages (SOURCES: naver-site-registration, 2026-11-30).
- robots.txt: 4xx means allow all; 5xx means allow nothing (an earlier copy may be used briefly); a robots.txt served as HTML may read as none, so require `text/plain` (SOURCES: naver-robots, 2026-11-30).
- A crawl request takes one day to several weeks (SOURCES: naver-crawl-request, 2026-11-30), and content shows up to a week after Yeti's visit (SOURCES: naver-site-registration, 2026-11-30); a page missing after a few days is not yet a fault.
- Reports cover web-search areas only, keep 90 days and run a week behind (SOURCES: naver-reports, 2026-11-30).
- Yeti refused by a firewall: "Logs and bot verification". Naver takes IndexNow (LAUNCH.md). Daum: KOREA.md.

## Security issues and hacked sites

- The Security issues report lists hacked content, malware and unwanted software, and social engineering; pages may get a warning label or interstitial. Types: malware, code injection, content injection, URL injection, deceptive pages, deceptive embedded resources, harmful downloads. Samples are incomplete, and an issue with no examples still affects pages (SOURCES: gsc-security-issues, 2026-11-30). The report, not your browser, says whether it is fixed.
- **Signs:** a "new owner verified" notice nobody recognises; masses of pages in random directories (Japanese keyword, cloaked keyword, gibberish hacks); unknown sitemap files or `google*.html` token files; spikes of new pages in logs. Search `site:example.com` in Google and in another engine.
- **Look safely:** never open suspect pages in a normal browser; hacks serve spam by user agent or referrer and may show the owner a 404. Use URL Inspection (Google's view) and `--compare-ua`; search source and output for `eval`, `base64_decode`, `unescape`, and pharma or "earn money" terms. User-agent parity misses cloaking keyed on Googlebot's IP addresses (our advice).
- **Crawl checks:** sitemap URLs matching no route; link and script hosts outside the allow-list; a random path answering 200; hidden text or links; unknown iframes (our advice).
- **Clean up:** keep a marked copy of the infected state; restore clean code; update software and drop unused plugins; fix the hole; change every password. Diff every sitemap against the real routes and delete sitemap and token files you did not create. On a Git-deployed site, redeploy a known-good commit, rotate every secret and deploy token the build or runtime could read, and review the lockfile and the CI and deploy access list (our advice). Remove an attacker's owner and tokens only once the site is secure.
- Use the Removals tool only for new spam URLs you never want indexed, and make them return 404 too.
- **Request review** once every issue is fixed and Google can reach the pages: the issue, the steps, the outcome; never resubmit while a request is open; reviews take a few days to a few weeks. A site that flips between clean and infected is a repeat offender and cannot request a review for 30 days (SOURCES: safe-browsing-repeat-offender, 2026-11-30).
- **Bing** documented (2013) a malware alert in its Message Center and a re-evaluation request; a failed re-scan blocks a new request for some time, so clean everything first; menu names may have changed (SOURCES: bing-malware-review, 2026-11-30).
- **Prevent:** strong passwords, updated software, third-party scripts and ads chosen with care, user content under one path with links marked `rel="ugc"`; audit third-party scripts one by one for a sneaky mobile redirect.

## Manual actions

- A human reviewer found a spam-policy violation. It shows in the Manual actions report and the message panel; pages or the whole site rank lower or drop, with no warning to users; the action shows the affected URL pattern (SOURCES: manual-action-review, 2026-11-30).
- Actions an engineering team can trigger: back-button hijacking, cloaking or sneaky redirects, sneaky mobile redirects, site abused with third-party spam, user-generated spam, structured data issue, unnatural links, thin content, hidden text or keyword stuffing, site reputation policy, plus News and Discover actions (SOURCES: manual-action-review, 2026-11-30). Policies: CONTENT.md.
- Site reputation abuse: since 2026-08-30 the manual action does not apply for searchers in the EEA, where the section may instead be separated and rank on its own (SOURCES: site-reputation-eea, 2026-11-30).
- **Fix** every affected page (a partial fix earns nothing) and make them reachable: no login, paywall, robots.txt block or noindex. Never move them to a subdomain or another site: that is policy circumvention and can bring broader action (SOURCES: spam-policies, 2026-11-30).
- **Request Review:** the exact issue, the steps taken, the outcome, examples of bad content removed and good content added; say so if the site was bought with the problem; no resubmitting before the decision; expect several days or weeks, longer for links (SOURCES: manual-action-review, 2026-11-30). Premature requests slow the next review.

## Owners and tokens

- Roles: Owner, Full user (sitemaps, removals, review requests, validation), Restricted user (view only), Associate; only owners manage users. At most 100 non-owner users, each a person's Google Account (no group address); a verified owner can only be removed, not downgraded (SOURCES: gsc-permissions, 2026-11-30). Check a permission in the UI before relying on it.
- Verified owners hold a token on the site or in DNS; delegated owners were added by an owner. Removing a person in the UI is not enough: delete every token of theirs under "Unused ownership tokens", or they can verify again.
- Keep at least two verified owners, one a role account: if every verified owner goes, everyone else loses access after a grace period. Review users and unused tokens at each launch and each departure, and keep two owners in every webmaster tool (our advice).
- Tokens are re-checked; a missing one brings a warning, then loss of access. Never overwrite another owner's token; keep a second method (SOURCES: gsc-verification, 2026-11-30). Taking over a site: verify yourself, then remove the old owners' tokens.
- An HTML-file or meta-tag token lives in the repo, so removing it is a commit and deploy; a DNS token is a DNS change (our advice).
- An owner nobody recognises: assume a hack; secure the site, then remove the owner and their tokens.
- Service accounts for the Search Console or Indexing API count as users: review them with the rest, and remove them with their tokens when the job retires (our advice).

## Logs and bot verification

Use logs when a verified crawler gets 403 or 5xx, a firewall or CDN is suspected, or a large site wastes crawl. Crawl Stats is Google's own record: totals, response codes, file types, purpose, Googlebot type, 90 days of host status; root-level properties only; each redirect hop counts (SOURCES: gsc-crawl-stats, 2026-11-30). On a small site use it and buy no log storage just for SEO (our advice).

**One IP:** a reverse lookup, then a forward lookup of the name it returns:

```text
nslookup <ip>
nslookup <host name from the first answer>
```

The name must end in `googlebot.com`, `google.com` or `googleusercontent.com` (Google), `search.msn.com` (Bing) or `.naver.com` (Naver), or another engine's names in LANGUAGE-ENGINES.md, and the forward answer must be the same IP. A user agent alone proves nothing (our advice).

**Many IPs:** match Google's range files (`common-crawlers.json` for Googlebot; moved on 2026-03-31 to `developers.google.com/static/crawling/ipranges/`) (SOURCES: googlebot-ip-ranges, 2026-11-30), Bing's `bingbot.json`, which can lag, so DNS stays the main test (SOURCES: bingbot-ip-list, 2026-11-30), and Naver's list, which changes without notice (SOURCES: yeti-verification, 2026-11-30). Refetch the lists daily (our advice). Count only Google's common crawlers as crawl: user-triggered fetchers ignore robots.txt, and the Site Verifier fetches token files.

**Rules:** never hardcode bot IP lists into a firewall or allow rule, and check that WAF, CDN and bot protection give Googlebot, Bingbot and every target engine's crawler a 200. Naver says never block its crawler by IP and use robots.txt; its Ads-Naver and Blueno robots may not fully follow robots.txt. Claimed bots that fail verification are harmless to rankings: count them, rate-limit at the WAF if they cost money; a verified bot getting 403 or 5xx is the urgent item (our advice).

**Compute,** in order: verified-bot 5xx, 429 and 404 on sitemap URLs; crawled URLs outside sitemap and routes; sitemap URLs with no verified hit in 30 days; response time to verified bots; redirect chains bots hit; new URL patterns (our advice).

**Retention:** hosts keep request logs briefly, often only for functions, so prerendered pages may be missing; Vercel's runtime logs last 1 hour to 3 days by plan (SOURCES: host-log-retention, 2026-11-30). Read the host's docs for the plan in use.

**IP privacy:** treat a full IP address in a log as personal data (our advice). Verify at ingest, keep only bot name, class, path, status, response time and the hour, and drop the IP; if raw logs must stay, keep them days not months, cut IPv4 to /24 and IPv6 to /48 after verifying, restrict access, and name the log processor in the privacy notice (our advice). Verify on the log host, not in CI with raw production logs (our advice). A log drain to a vendor ships visitors' IPs and user agents out: on projects with user money it is an ADR choice, and a drain that drops IP and user agent cannot verify bots, so use Crawl Stats there (our advice).
