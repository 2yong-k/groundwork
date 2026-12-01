# Local

Read this only when customers meet the business in person during stated hours, at its place or at theirs. A web-only product, a P.O. box or a virtual office has no local presence: record that and skip this file. (SOURCES: business-profile-eligibility, 2026-11-30)

## Business profiles

- **Google Business Profile:** for a physical location customers can visit, or a business that travels to customers. Virtual offices, P.O. boxes and mailboxes are ineligible; a co-working office only with signage, customers received in business hours and its own staff. One profile per business; on a move or rename, edit it, never add a second. (SOURCES: business-profile-guidelines, 2026-11-30)
- A service-area business hides its street address; the area should not extend beyond about 2 hours of driving from its base, though larger areas may suit some businesses. Name as on signage and the website, with no keywords, slogans or location text (suspension risk); the fewest categories that describe the core business; a phone and website that belong to that location. (SOURCES: business-profile-guidelines, 2026-11-30)
- Verification: Google picks the method (phone or text, email, video, postcard) and it cannot be changed. A postcard usually arrives within 14 days and its code expires after 30; while waiting, do not edit name, address or category and do not request a new code. Review can take up to 5 business days; a site verified in Search Console can make it instant in some cases. (SOURCES: business-profile-verification, 2026-11-30) The user does this in the console; give the steps.
- Ranking is mainly relevance, distance and prominence (links and reviews count); "There's no way to request or pay for a better local ranking on Google." Complete, accurate data helps. (SOURCES: local-ranking, 2026-11-30) Google says current Merchant Center feeds and Business Profiles help visibility in AI responses too. (SOURCES: google-ai-optimization-guide, 2026-11-30)
- **Bing Places for Business:** free, now at bing.com/forbusiness, and imports a Google profile keeping name, hours and contact details. (SOURCES: bing-places, 2026-11-30)
- **Apple Maps:** managed in Apple Business (formerly Business Connect) at business.apple.com; point to the sign-in page, not guide sub-pages. (SOURCES: apple-business, 2026-11-30)
- **Naver Smart Place:** businesses in Korea whose location and phone are meaningful to users; barred types include duplicate registrations of one site with several phone numbers, no fixed location, adult verification and premium-rate numbers; medical institutions only if listed with the national health insurance review agency. (SOURCES: naver-smart-place, 2026-11-30)
- **Kakao Map:** the owner claims or creates the place in Kakao's store management (lookup by business registration number, then a review) and edits hours, prices, homepage and review replies there. Some categories cannot register, including schools, apartments and places that provide financial services, so finance and Web3 projects must not plan on it. Use the website's business name and homepage URL. (SOURCES: kakao-map-store, 2026-11-30) Search display in Korea: KOREA.md.
- Location pages: one per real location or service area, with unique content (staff, services, hours, directions). Near-identical city pages that funnel to one page are doorway abuse, and a "service areas" block that only lists place names can be keyword stuffing. (SOURCES: spam-policies, 2026-11-30) More in CONTENT.md.

## LocalBusiness markup and its limits

- It tells Google about hours, departments and reviews (reviews only on sites that capture reviews about other businesses). One `LocalBusiness` per location with the most specific subtype (`Restaurant`, `Dentist`); several types as an array, since `additionalType` is not supported. Required: `name` and `address` (a `PostalAddress`). Recommended: `geo` (at least 5 decimal places), `openingHoursSpecification`, `telephone`, `url`, `menu`. Any page may carry it; the page about the business is usual. (SOURCES: localbusiness-markup, 2026-11-30)
- Markup does not create or replace a Business Profile; the profile is set up in the console (our advice).
- Rating markup a business publishes about itself, as `LocalBusiness` or `Organization` or through an embedded third-party widget, is ineligible for star results. (SOURCES: review-snippet-rules, 2026-11-30) Required properties and testing: PAGES.md.
- Every value equals the one canonical name, address and phone below.

## Reviews

- Asking customers for honest reviews is fine (a Google link or QR code). Never offer incentives (money, discounts, free goods), discourage negative reviews or ask only happy customers, pressure people on the premises, dictate content or set staff review quotas; violations remove reviews and restrict the profile. (SOURCES: business-review-policy, 2026-11-30)
- Replies: professional, short and specific; never share the reviewer's private data; no deals or promotions in a reply; flag reviews that break policy. (SOURCES: business-review-replies, 2026-11-30)
- On the site: no fake or undisclosed incentivised reviews on the page or in markup. (SOURCES: review-snippet-rules, 2026-11-30) Health, finance and other regulated providers: CONTENT.md, Regulated verticals.

## One name, address and phone

- Google asks a business to appear as it does in the real world (signage, stationery, branding) (SOURCES: business-profile-guidelines, 2026-11-30) and does not call citation consistency a ranking factor. It builds profiles from crawled web content, including the official site, licensed data and user contributions, so conflicting strings across the web can feed wrong data into the profile.
- Keep one canonical name, address and phone string in one config source that the footer, contact page and structured data read; record it in the search-visibility ADR when the project has one; make every profile and main listing match it; skip mass directory submission (our advice).
