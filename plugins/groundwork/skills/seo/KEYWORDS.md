# Keywords and intent

Use this file to decide which queries a site serves and which page serves each one. Every tool number is an estimate; the live results page and the site's own Search Console data decide. MEASUREMENT.md owns Search Console's metrics and limits; CONTENT.md owns the publish rule for data-made pages and index control.

## Does anyone search for it

- Before planning pages, look up the problem the product solves and its category terms in the sources below, not only the product's name. If few people search for them, say in the report that search is a slow, secondary channel for this product (our advice).
- Low demand can still justify problem-first content: only pieces that pass the page map rules and lead to a product page, kept inside the site's expertise (our advice). Many pages on unrelated topics made in the hope that some rank are a search-engine-first warning sign (SOURCES: people-first-guide, 2026-11-30).

## Steps

Work a keyword set in this order (our advice):

1. **Seeds:** what the site really offers (services, products, places served) plus the words its customers use.
2. **Expand** the seeds with the sources below and their combinations (place x topic x service). The result is a list of candidates, never of pages.
3. **Check demand.** Write every number with its tool, place and period (for example "Keyword Planner, one country, last 12 months"), not only the date.
4. **Intent and live results:** classify each candidate (Intent) and read its results page.
5. **Map** each surviving intent to one page map row.
6. **Measure:** after launch, compare Search Console queries with the map and revise it (MEASUREMENT.md).

## Demand sources and their limits

Volume from any tool is an estimate, not the visits a page will get, and it differs by tool, place and period. A phrase missing from a tool is not a phrase nobody searches: check Search Console, autocomplete and the live results page.

- **Search Console** (the site's own property). Real queries, but only for this site and only where it was shown, so impressions are not the market's demand. Rare queries are left out of the query table, which then sums to less than the chart (SOURCES: gsc-query-data, 2026-11-30). Start here on any live site.
- **Google Keyword Planner.** A Google Ads tool: even keyword ideas need an Ads account with billing information entered, and keywords with very low volume or sensitive topics are not shown (SOURCES: keyword-planner-access, 2026-11-30). "Average monthly searches" covers the keyword and its close variants, averaged over 12 months by default, filtered by location and network, and rounded, so figures for several places may not add up (SOURCES: keyword-planner, 2026-11-30). Read a number as "roughly this phrase and its variants"; equal numbers for near-identical phrases are one group, not separate demand. "Competition" counts the advertisers that showed on the keyword: it describes paid search, never how hard an organic page ranks (SOURCES: keyword-planner, 2026-11-30). If the account shows ranges instead of numbers, use them only to rank keywords against each other (our advice).
- **Bing Webmaster Tools.** Free keyword research: trending keywords, related queries, long-tail ideas (SOURCES: bing-keyword-tool, 2026-11-30). It sits next to the site's own performance data of up to 16 months, and a site verified in Search Console can be imported (SOURCES: bing-webmaster-tools, 2026-11-30). A second source of real query data, for Microsoft's search surfaces.
- **Naver's search-ads keyword tool** (a service in Korean). Reached from a Naver Ads account. Naver's API documentation for it gives PC and mobile query counts, each the sum over the last 30 days, shown as "<10" below ten (SOURCES: naver-keyword-tool, 2026-11-30). The web screen's menu path is not documented: ask the user to open the tool and read its own labels. Naver's webmaster reports: KOREA.md.
- **Naver DataLab search trend.** Relative interest, not counts: each request scales its own highest value to 100, so two requests cannot be compared; put every term to compare in one request. Up to 5 groups of 20 terms, data from 2016-01-01, 1,000 API calls a day, device, gender and age filters (SOURCES: naver-datalab, 2026-11-30).
- **Kakao keyword planner** (Daum's search ads). Needs a keyword-ad account; it shows 30 days of ad requests, clicks and competing ads on Kakao placements, which are ad numbers, not organic volume (SOURCES: kakao-keyword-planner, 2026-12-01).
- **Other local engines' tools** (Yandex Wordstat, Baidu, Sklik for Seznam): LANGUAGE-ENGINES.md.
- **Google Trends.** Interest scaled 0 to 100 by share of all searches in the chosen place and period, so 100 is not 100 searches. It is sampled, shows low-volume terms as 0, can show noise for rare queries, and filters out searches that AI Mode and AI Overviews make internally (SOURCES: google-trends, 2026-11-30). Good for comparing known terms and for seasonality, weak for niche phrases.
- **Autocomplete.** A lead for wording, not volume: predictions mix real searches with word patterns found across the web, vary by place, time and the user's history, and are not a list of the most common queries (SOURCES: google-autocomplete, 2026-11-30). Do not compare it with Trends.
- **Customers' words:** support and contact questions, sales or enquiry forms, the site's internal search, reviews, and the queries that already reach its top pages. A source of phrasing, not of volume; keep aggregated phrases only, never a person's message or personal data (our advice).
- **Third-party tools** (Ahrefs, Semrush and similar). Estimates of volume, difficulty and a competitor's ranking terms, with column names that differ by vendor. Use them to rank ideas and find competitor topics, never to forecast visits.

## Intent

Google's own intent classes are in its Search Quality Rater Guidelines, section 12.7: Know (some of them Know Simple), Do, Website and Visit-in-person; raters are told not to force the line between Do and Know (SOURCES: rater-guidelines, 2026-11-30). Raters judge Google's systems and no single rating moves a page: the guidelines show what Google wants to reward, not a ranking checklist.

The four-class model (informational, navigational, commercial, transactional) and the awareness, consideration and decision funnel are industry methods, not Google's taxonomy. Plan with either, mapped onto Google's classes (our advice):

| Google class | Four-class model | Page type that fits |
|---|---|---|
| Know, Know Simple | Informational | Guide, explainer, comparison |
| Do | Commercial, transactional | Tool, calculator, product, list, sign-up |
| Website | Navigational | Home or brand page; worth building only for the site's own brand |
| Visit-in-person | None (local intent) | Location or listing page with a real address and hours (LOCAL.md) |

In the funnel, awareness pages explain the problem and its causes, consideration pages compare methods and costs, and decision pages name the provider and the action (our advice).

A query can carry several reasonable intents (a place name can mean the official site, directions or information); raters are told to accept every reasonable reading and do query research (SOURCES: rater-guidelines, 2026-11-30). Give each URL the intent the live results favour, and serve a second intent with a link or a section, not a second purpose for the same URL (our advice).

## Reading the live results page

Before planning a page, read the results for its phrase (our advice):

1. Search in the target language and place, signed out in a clean window, on mobile and on desktop.
2. Note the result types (guides, product or list pages, tools, maps, video, forum threads, an AI answer), who ranks (brands, publishers, directories) and the dominant format.
3. If no result looks like the planned page, the page probably does not fit the intent: change the page type or the phrase.
4. Write the date next to what you saw; results change.

Google gives raters the same instruction for ambiguous queries; for a site owner it is method, not a Google rule.

Related searches and "People also ask": Google says a site cannot control them, related searches are generated from the query and what others searched, the display varies by device, location and language, and they are worth reading for topic ideas (SOURCES: serp-features, 2026-11-30). Record them with the date and never store them as facts (our advice).

Read results by hand or from what the user pastes. Never script queries to Google or scrape its results to check rankings: Google's spam policies call that machine-generated traffic (SOURCES: spam-policies, 2026-11-30). Rankings come from Search Console (MEASUREMENT.md). Where an AI answer sits above the results, note it; AI-SEARCH.md covers how its sources are chosen.

## Page map

One row per intent, not per phrase. Google says its language matching relates a page to many queries even without their exact words, so one page serves a cluster of phrasings with one intent; split pages only when the intent or the best format differs.

```text
Phrase cluster                       Intent  Page type    Primary URL                Conversion      Evidence (date)
how to [task], [task] steps          Know    Guide        /guides/[topic]            guide_to_tool   results read 2026-12-01
[tool] calculator, estimate [thing]  Do      Calculator   /tools/[tool]              generate_lead   Search Console, Nov 2026
```

Rules for the map (our advice):

- Each row has one primary URL, one intent, one page type and one named conversion (a key event, MEASUREMENT.md).
- Rank rows by intent fit, by whether the site can give an answer the current results lack, and by the path to the conversion; volume comes after. A low-volume phrase close to the action can beat a high-volume one whose readers never act.
- List the follow-up questions a reader of the page has and answer the real ones on the page, instead of cutting it into question-sized pages (our advice). AI-SEARCH.md explains why AI answers reward this.
- Topic clusters (a hub page linking its sub-pages) are a planning method, not a Google feature (our advice).
- A reader's path can run from a guide to a tool or list, then a detail page, then an optional request. Link each step only where it helps the reader: it is a path for people, not something Google ranks or requires (our advice).
- Pages made from data (places x topics x services): the combination count is a count of candidates, not of pages. Near-identical pages for every combination fall under Google's scaled content abuse and doorway abuse policies (SOURCES: spam-policies, 2026-11-30). A candidate gets a row only after it passes CONTENT.md's publish rule; the rest are not generated.
- In a groundwork project the map lives in the spec's `## P10 — Search visibility` section: fill the page types table's target query and intent columns, and the data-made pages table (publish rule, URL pattern, data source, count, how many pass). Anywhere else, keep the map in the project's docs next to the route list.

## Cannibalization

Google documents consolidating duplicate or near-duplicate pages with redirects or `rel="canonical"`, and treats a canonical as a hint, not a rule; its pages do not define "keyword cannibalization". So (our advice):

1. Find overlaps in Search Console: filter the Performance report to one query and open the Pages tab. Two or more URLs sharing its impressions is the signal.
2. Same intent and substantially the same content: merge into one page and redirect the other to it, or point its canonical there (CONTENT.md, duplicate content; CRAWL.md checks the result).
3. Different intents: keep both and sharpen each toward its own intent (title, opening, internal links), linking each to the other.
4. Merge or redirect only true duplicates: two pages showing for the same query are not duplicates for that reason alone.
