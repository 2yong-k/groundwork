# Shopping and news

Read this when the site sells products or takes orders on its pages, or publishes dated articles. Product and article markup rules in general (required properties, dates, authors, images): PAGES.md. Paid shopping ads and paid placement are out of scope.

## Product markup

- Two features, two shapes. Product snippets: pages where people cannot buy directly (reviews, comparisons). Merchant listings: pages where the merchant sells. A shop uses merchant listings: `Product` with `name`, `image` and `offers` as an `Offer` (not `AggregateOffer`) with `price` above 0 and `priceCurrency`; add `availability`, `shippingDetails`, `hasMerchantReturnPolicy`, `itemCondition`, `priceValidUntil`, `gtin` or `mpn`, `brand`, `sku`. A free item uses the product-snippet shape (SOURCES: merchant-listing-markup, 2026-11-30).
- Put Product markup in the server HTML: markup made by JavaScript can make Shopping crawls less frequent and less reliable, which matters for price and stock (SOURCES: merchant-listing-markup, 2026-11-30).
- Price, availability and shipping in the markup equal what the page and checkout show. Staging and production share one build, so values come from run-time data, staging stays noindex, and price checks run against production only (our advice).
- Variants: `ProductGroup` with `variesBy`, `hasVariant` or `isVariantOf`, and `productGroupID`; a unique ID for each variant and group; each variant has its own URL that preselects it (query parameters are fine) and shows its own image, price and stock (SOURCES: product-variants, 2026-11-30). One page with a variant picker: one canonical for the group, normally the base URL with no variant chosen. One page per variant: full markup on each page, no group canonical (SOURCES: product-variants, 2026-11-30).
- Search Console has a Merchant listings report (pages that sell) and a Product snippets report; use the first for a shop (SOURCES: merchant-listing-markup, 2026-11-30).
- Product markup must not promote widely prohibited or regulated goods (weapons, recreational drugs, tobacco and vaping, gambling products) (SOURCES: merchant-listing-markup, 2026-11-30). Regulated verticals: CONTENT.md.

## Merchant Center

- Merchant Center is optional for rich results in Search and required for the Shopping tab. A small, slow-changing catalog can rely on crawled pages and markup; send a feed (file or API) for a large or fast-changing catalog, for quick stock updates, or for data not on the page (SOURCES: share-product-data, 2026-11-30).
- Free listings: product pages only (not home, category or policy pages), on by default for new accounts, shown on Search, Images, Lens, Maps, YouTube, the Shopping tab and Gemini, never guaranteed. Required attributes: `id`, `title`, `link`, `image_link`, `price`, `description`, `availability`; required when they apply: `condition`, `brand`, `gtin` (or `mpn`), `item_group_id` for variants, apparel attributes, `multipack`, `is_bundle` (SOURCES: merchant-free-listings, 2026-11-30). A shop should have an account with its site verified and claimed even without a feed (our advice).
- Use the Merchant API or file feeds. The Content API for Shopping was sunset on 2026-08-18, with requests failing from 2026-09-01; Google's merchant-listing page still names it, which is stale (SOURCES: merchant-api, 2026-11-30).
- Verify and claim the site with the shop platform, an e-mail code, or an HTML file or meta tag; Google Tag Manager and Google Analytics are only alternatives. Use the file or the tag: no tracking script is needed (SOURCES: merchant-verification, 2026-11-30). Optional Google add-ons that load outside scripts (conversion tags, review badges) are not recommended here: they break a strict CSP and must never sit on money pages (our advice).
- Feed and page can disagree through lag. Turn on automatic item updates, which correct price, sale price, availability and condition from the landing page's markup (SOURCES: merchant-auto-updates, 2026-11-30).
- Korea: Naver Shopping price comparison, for a shop outside Naver's own marketplace, is a paid channel that needs a business operated in Korea, documents and a product feed (SOURCES: naver-shopping, 2026-11-30). It is not organic search: name it and leave the decision to the owner (our advice). Naver search itself: KOREA.md.

## Stock and removal states

- Keep availability the same on the page, in the markup, at checkout and in the feed; a mismatch gets the item disapproved. Merchant Center reads OutOfStock, SoldOut, Discontinued and InStoreOnly as out of stock (SOURCES: merchant-availability, 2026-11-30).
- Temporarily out of stock (our advice): keep the page and URL, mark `OutOfStock` (or `BackOrder` or `PreOrder` with the date visible when orders are taken), say so in text, disable the buy button.
- Discontinued for good (our advice). Google has no current page on it: remove it from the feed, since Merchant Center says not to keep it as out of stock (SOURCES: merchant-availability, 2026-11-30). The page answers 404 or 410 when no equivalent exists; a 301 only to a truly equivalent product. A "not found" page served with 200 is reported as a soft 404 (SOURCES: gsc-page-indexing, 2026-12-01). If the end date is known, `unavailable_after` is documented. Status rules: PAGES.md, Status of missing records.
- Launching a shop: never remove add-to-cart to hold sales; Google may use it to check the final price, tax and shipping. Mark products out of stock instead (in the feed, `excluded_destination`) so the site can be indexed before orders open.

## Shipping and returns

- Where Google takes shipping and return data, strongest first: product-level feed data in Merchant Center; settings in Merchant Center or Search Console; product-level merchant-listing markup; organization-level markup. Feed data beats page markup (SOURCES: merchant-listing-markup, 2026-11-30).
- Organization-level markup: `MerchantReturnPolicy` under `Organization` with `hasMerchantReturnPolicy`, `ShippingService` with `hasShippingService`. A return policy needs `applicableCountry` and `returnPolicyCategory` (plus `merchantReturnDays` for a fixed window) or `merchantReturnLink`. When both levels exist Google uses the product-level one (SOURCES: return-shipping-markup, 2026-11-30).
- A policy that changes often is easier to keep right outside code: account-level shipping and return settings in Search Console are copied to Merchant Center automatically (SOURCES: merchant-listing-markup, 2026-11-30). State each policy in one place (our advice).
- Free listings need shipping settings or the `shipping` attribute in a listed set of countries, among them South Korea, the United States, the United Kingdom, Japan and Germany; check the live list before launch. A return policy in Merchant Center is recommended (SOURCES: merchant-free-listings, 2026-11-30).

## Catalog navigation

- Google ignores fragments, so `/product/shirt#black` and `#white` are one page: show variants with `?key=value` parameters, never repeat a parameter, never link to session or time parameters.
- Category pages: each page has its own URL (`?page=n`) linked with `<a href>`; the first page is not the canonical of the others. Google does not click "load more" or scroll, so each chunk needs a real link; a sitemap or feed also helps Google find every product.
- Faceted filters, sort orders and crawl load: CRAWL.md.

## Google News and Top stories

- No application exists to become a Google News source: eligible content is found by crawling and must follow the Google News content policies. Publisher Center manages content; it is not a gate. Blocking `Googlebot-News` removes the site from Google News (SOURCES: google-news-eligibility, 2026-11-30).
- Top stories and the News tab in Search are automatic: good content within the News policies, no special markup. `Article` or `NewsArticle` markup is optional and only says what the page is (SOURCES: top-stories, 2026-11-30).
- Show a visible, labelled publication or "Last updated" date near the headline, matched by `datePublished` and `dateModified`; never change a date without a real update. Date rules: PAGES.md.
- A news sitemap is optional and helps new articles be found sooner: only articles from the last two days, at most 1,000 `news:news` entries per file, each with `news:publication` (`name`, `language`), `news:publication_date` and `news:title`. A separate news sitemap is easier to track in Search Console; an empty file after a quiet period is fine (SOURCES: news-sitemap, 2026-11-30).
- The Google News performance report covers news.google.com and the Google News app, not the News tab in Search, which is the Search performance report filtered to the News type; it appears only with enough impressions (SOURCES: news-performance-report, 2026-11-30).
- Naver and Daum news partnerships are editorial reviews for news media, not something a product or app site plans for (our advice).

## Discover

- Content is eligible when it is indexed and meets the Discover content policies; no special markup is needed and nothing is guaranteed (SOURCES: discover-images, 2026-11-30).
- Images: at least 1200 px wide, more than 300,000 pixels in total, 16:9 where possible, `max-image-preview:large` allowed, and a relevant image in `og:image` or markup, not a logo or text-heavy image (SOURCES: discover-images, 2026-11-30). Set `max-image-preview:large` explicitly (PAGES.md, Robots directives).
- Policies: no dangerous, deceptive, harassing, hateful, manipulated, medical, sexually explicit, violent-extremist, violent or vulgar content; ads must not outweigh content or pose as editorial; no misleading previews; clear dates, bylines, author, publisher and contact information. Repeated violations can end eligibility (SOURCES: discover-policies, 2026-11-30). News and Discover policy manual actions: INDEXING.md.
- Discover may not recommend job applications, petitions, forms, code repositories or satire without context: a product app, a form or a job board should not expect Discover traffic (SOURCES: discover-images, 2026-11-30).
- Discover traffic follows user interests and Search updates and is less dependable than query traffic: treat it as extra, never as a goal (SOURCES: discover-images, 2026-11-30). The Discover report covers the last 16 months, appears only after enough impressions, and counts an impression when the card scrolls into view (SOURCES: discover-images, 2026-11-30).
