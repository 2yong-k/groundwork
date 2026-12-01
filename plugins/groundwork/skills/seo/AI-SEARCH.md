# AI search

Read this with the mode's file when the work touches AI answers, AI crawlers or a training opt-out. Measuring AI traffic is in MEASUREMENT.md; robots.txt mechanics and the crawl audit are in CRAWL.md; Naver's AI answers are in KOREA.md.

## Google AI features

- A page can be a supporting link in AI Overviews or AI Mode when it is indexed and eligible to show a snippet. Nothing else is required, and nothing guarantees it (SOURCES: google-ai-features, 2026-11-30).
- No special markup, schema.org type, machine-readable file or AI text file is needed. The basics apply: crawlable pages, internal links, text content, structured data that matches the visible text, and current Merchant Center and Business Profile data (SHOPPING-AND-NEWS.md, LOCAL.md) (SOURCES: google-ai-features, 2026-11-30).
- AI Overviews start from the ranked results and feed their snippets to the model, so ordinary ranking plus a usable snippet is the way in; on many queries no AI Overview shows at all.
- AI features may run several related searches across subtopics (query fan-out). Cover the sub-questions of an intent, not only the head term (our advice). See KEYWORDS.md.
- There is no separate crawler for AI features: Googlebot's robots.txt rules are the crawl control for Search, AI features included, and a noindex works only when Googlebot may crawl the page.
- Google's AI features page (last updated 2025-12-10) predates the Search Console control below and never mentions it. Where the two differ, follow the controls page (SOURCES: google-ai-features, 2026-11-30).

### Controls

- Per page: `nosnippet` keeps the page text out as a direct input to AI Overviews and AI Mode; `max-snippet` limits how much is used (not content a publisher licensed or supplied in structured data); `data-nosnippet` hides one passage; `noindex` removes the page from Search. Google ignores `noarchive` and `nocache` (SOURCES: ai-crawler-google, 2026-11-30).
- Per property: Search Console, Settings, Search generative AI. Default is Include. Exclude removes the site's links and content from AI Overviews, AI Mode and Discover AI features within a few days, and the site then gets no traffic or impressions from them. It is not a ranking signal, it does not limit training, and a child property inherits from the closest parent unless set (SOURCES: google-ai-control, 2026-11-30).
- Google's own choice table (SOURCES: ai-crawler-google, 2026-11-30):

| Goal | Control |
|---|---|
| Stay in Search and AI features, limit training | Disallow `Google-Extended` in robots.txt |
| Stay in Search, leave AI features | Search generative AI control set to Exclude; do not disallow `Google-Extended` |
| Limit both | Both of the above |
| Keep a page out of everything | `noindex` |

Never write that one control is the only way to limit AI Overviews: the property control and the per-page snippet rules both do.

### Reports

Impressions in AI Overviews and AI Mode are in Search Console's Generative AI performance report (SOURCES: gsc-genai-report, 2026-11-30); clicks are in the Performance report under the Web search type, which also counts that activity. Never say AI features appear in only one of them. Bing's AI Performance report counts citations, not clicks. Details: MEASUREMENT.md.

## Crawlers and controls

This table is the one dated vendor token list: the project's robots.txt, its search-visibility ADR and the route registry's `AI_TRAINING.agents` (in `src/seo/site.ts`, where the project has one) take their names from it. Names and tokens change; apply the facts rule to each row's date.

| Vendor | Search and answers | Training | Fetches for a user | Source |
|---|---|---|---|---|
| Google | `Googlebot` | `Google-Extended` (token only) | `Google-Agent`, `Google-GeminiNotebook` (SOURCES: google-user-fetchers, 2026-11-30) | (SOURCES: ai-crawler-google, 2026-11-30) |
| OpenAI | `OAI-SearchBot` | `GPTBot` | `ChatGPT-User` | (SOURCES: ai-crawler-openai, 2026-11-30) |
| Anthropic | `Claude-SearchBot` | `ClaudeBot` | `Claude-User` (honours robots.txt, per Anthropic); `Claude-Agent` (hosted browser) (SOURCES: claude-agent, 2026-11-30) | (SOURCES: ai-crawler-anthropic, 2026-11-30) |
| Perplexity | `PerplexityBot` (not used for foundation models) | none listed | `Perplexity-User` | (SOURCES: ai-crawler-perplexity, 2026-11-30) |
| Apple | `Applebot` | `Applebot-Extended` (token only) | none listed | (SOURCES: ai-crawler-apple, 2026-11-30) |
| Meta | `meta-webindexer` | `meta-externalagent` (also indexes for Meta products) | `meta-externalfetcher`; `facebookexternalhit` (link previews) | (SOURCES: ai-crawler-meta, 2026-11-30) |
| Amazon | `Amzn-SearchBot` | `Amazonbot` | `Amzn-User` | (SOURCES: ai-crawler-amazon, 2026-11-30) |
| Microsoft | `Bingbot` (Bing, Copilot) | `Bingbot`; `__usage_ai-training` from 2027-02-01 | none listed | (SOURCES: ai-crawler-microsoft, 2026-11-30) |
| DuckDuckGo | `DuckAssistBot` (not used for training) | none listed | none listed | (SOURCES: ai-crawler-duckduckgo, 2026-11-30) |
| Common Crawl | none | `CCBot` (open dataset; its page does not say who trains on it) | none | (SOURCES: ai-crawler-commoncrawl, 2026-11-30) |

Also seen: `GoogleOther` (generic non-Search crawls; blocking it is not a training opt-out), `OAI-AdsBot` (checks pages submitted as ChatGPT ads; not training), `meta-externalads`.

- Search and training are separate switches at every vendor above, Google and Apple included. Blocking a search or answer bot costs visibility in that vendor's answers: a site that blocks `OAI-SearchBot` is left out of ChatGPT search answers except as a navigational link, and Anthropic says blocking `Claude-SearchBot` can reduce visibility in Claude's answers.
- Who reads robots.txt how: `Applebot` follows the `Googlebot` rules when robots.txt does not name it, ignores crawl-delay and renders pages (keep JS and CSS open); `Amzn-SearchBot` follows other search bots' rules when not named. Changes take about 24 hours at OpenAI, Perplexity, Amazon and Meta and 72 hours at DuckDuckGo; Amazon may cache robots.txt for up to 30 days.
- Fetchers acting for a user may ignore robots.txt (`ChatGPT-User`, `Perplexity-User`, `Amzn-User`, `meta-externalfetcher`, Google's user-triggered fetchers); Anthropic says `Claude-User` honours it. robots.txt is a request, not access control: private or paid content needs authentication.
- Hosted browser agents are allowed or blocked at the CDN or WAF, not in robots.txt: `Claude-Agent` sits in a real browser user agent with IPs published at claude.com/.well-known/sail (SOURCES: claude-agent, 2026-11-30), and `Google-Agent` is matched by its token plus an IP from Google's user-triggered-agents.json (SOURCES: google-user-fetchers, 2026-11-30).
- Verify before trusting a bot hit: user agents are spoofed. Use the vendor's IP list or reverse DNS (`nslookup <ip>`, then confirm the name maps back; `CCBot` hosts end in `.crawl.commoncrawl.org`). A log count of AI bots counts claimed agents unless verified (INDEXING.md). Opt out with robots.txt, not an IP block: Anthropic warns that blocking its IPs can stop it reading robots.txt.
- A CDN or WAF bot rule can block crawlers before robots.txt is read, and CDN defaults change. Before launch and after any CDN change, check in the CDN's bot settings and edge logs that `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot` and `bingbot` get 200 on the real host, not only on the origin. A request that only sends the user agent string tests the user agent rule, not IP rules (our advice).
- Cloudflare's `Content-Signal` robots.txt line is a Cloudflare convention that no vendor page we checked says it reads; do not generate it by default (our advice).
- Browser agents read the DOM, the accessibility tree and screenshots: real buttons and links, labels tied to inputs, no transparent overlays over controls, a stable layout. This is the same work as accessibility (PAGES.md).

## Opting out of training

- Ask the owner, per vendor, and record the answer in the search-visibility ADR. Where the project has the route registry, `AI_TRAINING` is `{ allow: true, agents: [] }` or `allow: false` with exactly the chosen tokens, and robots.txt is the same in every environment (our advice).
- When the owner says no to training, the usual set is `GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `Amazonbot`, `meta-externalagent`, `CCBot` and `__usage_ai-training`. Never block a search or answer token for this (our advice).

```text
User-agent: GPTBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: __usage_ai-training
Disallow: /
```

One group per token, as above, for each token chosen; a `User-agent: *` group never covers `__usage_ai-training` (SOURCES: ai-training-draft, 2026-11-30).

- What each opt-out also costs: disallowing `Google-Extended` also removes the site from Gemini Apps grounding (Google says sites that specifically allow it are eligible there), and the ADR must say so; `meta-externalagent` also indexes for Meta products; `Google-Extended` does not stop a model citing a site that other sites mention or link to.
- `Google-Extended` is a robots.txt token with no user agent and no crawler of its own: Googlebot, GoogleOther and Google's other training and grounding crawlers record each page's status as they crawl. It covers training and grounding for Gemini and other products outside Search, and does not cover spam and safety models, task-specific models, or accessibility, transcription and translation features. It does not change Search inclusion, ranking, or AI Overviews and AI Mode (SOURCES: google-extended, 2026-11-30).
- No single robots meta value means "do not train" across vendors. Use the robots.txt tokens, and add page-level tags only where a vendor documents them:
  - Amazon reads `noarchive` as "do not use the page for model training" (SOURCES: ai-crawler-amazon, 2026-11-30).
  - Microsoft: under its 2023 rule `NOARCHIVE` keeps content out of Bing's AI answers and training and `NOCACHE` limits answers to URL, title and snippet. From 2027-02-01 it honours a `bingbot` robots meta tag or X-Robots-Tag with `ai-training:disallow` (overrides robots.txt) and `ai-grounding:disallow` or `ai-grounding:disallowextended` (grounding is page-level only; there is no site-wide robots.txt form). Default is Allow. After 2027-03-01 `noarchive` and `nocache` no longer count as these preferences (SOURCES: bing-ai-preferences, 2026-11-30).
  - Sites using `NoArchive` or `NoCache`: from 2026-12-15, record a temporary grounding preference in Bing Webmaster Tools and publish the new tags by 2027-03-01, or those pages default to Allow for grounding until recrawled. A temporary preference ends at the recrawl or on 2027-09-30, whichever comes first; there is no temporary training setting (SOURCES: bing-ai-preferences, 2026-11-30).
  - These Bing preferences control use, not crawling: an Allow does not lift a robots.txt block of Bingbot (INDEXING.md).
  - Google ignores `noarchive`; its training opt-out is `Google-Extended`. Apple's `nosnippet` keeps text out of the context for its AI answers, which is grounding, not training (SOURCES: ai-crawler-apple, 2026-11-30).
- The shared token: an IETF individual draft (latest -01 of 2026-11-16, expires 2027-05-20) defines a robots.txt group `User-agent: __usage_ai-training` with ordinary Allow and Disallow rules. It is not adopted by a working group and is not a standard (SOURCES: ai-training-draft, 2026-11-30). Adoption on the checked date: Anthropic has begun recognizing the signal and is rolling it out, and a rule naming `ClaudeBot` takes priority (SOURCES: ai-crawler-anthropic, 2026-11-30); Microsoft honours it from 2027-02-01 (SOURCES: bing-ai-preferences, 2026-11-30); Google intends to support it in early 2027 and plans to read it as a `Google-Extended` disallow when `Google-Extended` is not named (SOURCES: ai-crawler-google, 2026-11-30). The other vendors' pages do not mention it, so keep the named tokens.
- Opting out of answers, not training, has a stated cost: Microsoft says disallowing grounding reduces brand visibility in AI experiences, does not change Bing search eligibility, and neither choice guarantees inclusion, traffic or payment (SOURCES: bing-ai-preferences, 2026-11-30); Google's Exclude means no traffic or impressions from its AI features (SOURCES: google-ai-control, 2026-11-30).

## `llms.txt`

- Google Search does not use llms.txt, and Google's AI guide says no AI text files are needed to appear in Search (SOURCES: google-ai-optimization-guide, 2026-11-30).
- No AI vendor documents reading a site's llms.txt. On the checked date these pages were searched for it: Google's AI controls, Google-Extended, common crawler, user-triggered fetcher, robots meta, AI features and AI optimization pages; the crawler pages of OpenAI, Anthropic (also its hosted-browser page), Perplexity, Apple, Meta, Amazon, DuckDuckGo and Common Crawl; five Bing blog posts on AI answers, AI reports and sitemaps. The only hits were Google's statement that Search ignores it and vendors' own documentation indexes. Not checked: Bing's Webmaster Guidelines, OpenAI's help centre, Copilot's docs, Naver. Say "no vendor documents it"; never "AI engines read it" and never "no AI engine reads it" (SOURCES: llms-txt, 2026-11-30).
- It does not replace robots.txt, the sitemap, internal links or real content.
- It is optional and is not a visibility lever; do not sell it as one (our advice).
- If the owner wants one anyway: the proposal (v2.1, a community proposal, not a standard) puts the file at `/llms.txt` or a subpath, with one H1 (the only required part), an optional blockquote summary and H2 sections of links; it also proposes clean Markdown copies of pages, which nothing above needs (SOURCES: llms-txt, 2026-11-30).
- A shipped `/llms.txt` answers 200 with text, never a 5xx or an HTML error page (our advice).
