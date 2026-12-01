---
name: seo
description: "Use when the work is about how a site or app is found through search: SEO, organic traffic, Google, Bing, Naver, Yandex, Baidu, Seznam, keywords and intent, which pages to publish, titles, canonical URLs, robots.txt, sitemaps, structured data, Search Console or other webmaster tools, pages not indexed, a site move, AI search and AI crawlers, local, product or news search, or App Store and Google Play search (ASO). Plans pages, audits pages, crawls a site the user names, runs launch and after-launch checks, in any project."
argument-hint: "[a URL, or plan, audit, crawl, launch, indexing, move, aso]"
---

# SEO

How a site or app is found through organic search, in any project: plan the pages, audit them, crawl the site, launch and watch it, move it, and list an app in the stores. Paid search and paid installs are out of scope. The topic files below hold checked facts with their sources and our method, labelled; read only the files the mode names.

Skill directory: `${CLAUDE_SKILL_DIR}`. The other files of this skill write this directory as CLAUDE_SKILL_DIR in their `node` commands; the shell does not fill it in, so put this path in its place, inside the double quotes.

## First: does search apply

Search is for public pages a stranger should find. Logged-in screens, admin apps and internal tools get authentication and noindex, not optimisation; previews and other non-production hosts get noindex at run time. Say so, check that each such URL answers 401 or a login redirect or carries noindex (one crawl of that origin shows it), and stop there. A native app's own screens are found through the stores: go to ASO.md. A product with both gets each part its own treatment: the public web pages here, the store listing in ASO.md.

## The project

- **A groundwork project with the search-visibility ADR** (`docs/adr/*-search-visibility.md`) and the spec section `## P10 — Search visibility`: follow them. A change to what they decide (origin, URL form, engines, AI crawler policy, measurement) goes through a new ADR, never an edit of the old one.
- **The route registry** `src/seo/site.ts` and the check `e2e/seo.spec.ts`, if present: take the page types, sample URLs, origin and URL form from the registry; a new public page type is added there first, and the project's test command then checks it.
- **Any other project:** read the stack (framework and its config, routes, the deploy host, existing `robots`, sitemap and metadata code) and ask only what cannot be seen: which pages are public, the one canonical origin, the service languages (they decide the local engines: LANGUAGE-ENGINES.md), the engines that matter.
- **Placing the search check** in a Next.js project: from the project's git top folder (the tool refuses elsewhere) run `node "${CLAUDE_PLUGIN_ROOT}/skills/new/tools/place.mjs" seo-spec`. It writes `e2e/seo.spec.ts` and `src/seo/site.ts`; fill the registry from the ADR or the answers above (its filled-in test stays red until the origin is the real one). The spec needs `@playwright/test`. An existing site places it only after its crawl audit and page audit pass, so the check starts green and guards what was fixed.

## Modes

| Mode | The user wants | Read |
|---|---|---|
| Plan | Which queries to serve and which page serves each; pages made from data and when to publish them; the spec's query and intent columns | KEYWORDS.md, CONTENT.md |
| Page audit | One page or one page type checked: title, snippet, canonical, robots, structured data, share cards, images, speed, mobile | PAGES.md |
| Crawl audit | A whole origin walked: status codes, redirects, links, `robots.txt`, sitemaps, duplicates | CRAWL.md, then `node "${CLAUDE_SKILL_DIR}/crawl.mjs" <url>` |
| Launch | Before the first public deploy, right after it, or when a new host, section or framework major goes live; the monitoring to set up after it | LAUNCH.md |
| After launch | A monitoring alert or a failed daily check, a drop in traffic, pages not indexed, a manual action, a hacked site | INDEXING.md, MEASUREMENT.md |
| Site move | A new domain, HTTPS, merged hosts, changed URLs, a new platform, host or CDN | MIGRATIONS.md, CRAWL.md |
| ASO | App Store and Google Play search: listing fields, assets, ratings, links between app and web | ASO.md |

An argument names the mode: `plan`, `audit` (page audit), `crawl`, `launch`, `indexing` (after launch), `move` or `aso`. A URL alone means a crawl audit of its origin, then a page audit of one sample per page type. With no argument, take the mode from what the user asks; ask only when two modes fit equally.

Add in any mode:
- STACKS.md: the site is not built on Next.js.
- NEXTJS.md: Next.js App Router.
- AI-SEARCH.md: AI answers, AI crawlers, a training opt-out, `llms.txt`.
- LOCAL.md: customers meet the business in person, at its place or at theirs.
- SHOPPING-AND-NEWS.md: products or orders on the site's pages, or dated articles.
- KOREA.md: the service is in Korean (Naver, Daum, Kakao).
- LANGUAGE-ENGINES.md: the service is in Chinese, Russian, Turkish, Belarusian, Kazakh, Uzbek, Kyrgyz, Tajik, Czech, Vietnamese or Japanese (Baidu, 360, Yandex, Seznam, Coc Coc, or nothing extra).
- MEASUREMENT.md: traffic, conversions, analytics, consent, AI referrals.
- SOURCES.md: look a row up by its name; do not read the whole table.

Before a crawl, confirm that the user runs the origin or may test it. For one URL use `node "${CLAUDE_SKILL_DIR}/crawl.mjs" <url> --max 1`, which requests only `robots.txt` and that URL.

## Report

Findings go most severe first, with the severities crawl.mjs prints: `error` = public pages kept out of search, private pages let in, or the crawl stopped; `warn` = a page or signal that search reads wrongly or not at all; `info` = worth knowing, no harm yet. Each finding:

```text
[<severity>] <finding>
URL: <the URL, or the page type and its sample URL>
Evidence: <what was seen, how (crawl, raw HTML, rendered page, a report the user pasted), and when>
Fix: <the smallest change, in the project's files where the fault is in code>
Source: <a SOURCES.md row, a primary URL, or (our advice)>
```

The report ends with what was not checked and why (no access, content only a browser renders, pages past `--max`), then the user's own steps in each tool or console (Search Console, Bing Webmaster Tools, Naver Search Advisor, another engine's tool, a store console): numbered, with what to paste back. Its last line is: A pass means eligible for search features, not that they will be shown.

## Facts rule

A volatile fact (a limit, date, version, crawler token, report or policy that an engine, store or framework may change) is written with its SOURCES.md row and checked day, as `(SOURCES: <row>, <YYYY-MM-DD>)`. When today is more than 6 months after that day, fetch the row's URL before stating the fact as current, state what it says now, and say in the report that it was re-checked and when; if the fetch fails, state it as last checked on that day. Never edit this skill's files. Method or opinion rather than a source's text ends with "(our advice)".

## Boundaries

This skill never signs in to or writes to a webmaster tool (Search Console, Bing Webmaster Tools, Naver Search Advisor, Daum, Yandex Webmaster, Baidu, Seznam Webmaster), a DNS zone, an analytics account or a store console: it tells the user what to do there, step by step, and reads what the user pastes back. It crawls only an origin the user names and runs or may test, at crawl.mjs's pace. It adds no third-party script to pages, no analytics to pages that handle money or sign-in, and no verification through an analytics or tag-manager script. It gives no legal advice: where law limits content it quotes the article and its date and says so.
