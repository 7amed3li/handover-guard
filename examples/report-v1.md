# Handover Guard report: saray-table

- Base URL: http://127.0.0.1:4173/
- Run at: 2026-12-17T08:16:17.197Z
- Score: 44/100
- Checks: 4 pass, 4 warn, 4 fail (of 12)
- Previous score: none, this is the first recorded run for this URL

## Regressions since the previous run

None.

## Resolved since the previous run

None.

## Checks

| Status | Check | Detail |
| --- | --- | --- |
| PASS | Homepage reachable | Homepage returned HTTP 200. Evidence: http://127.0.0.1:4173/ |
| PASS | Page title | Title present (30 characters). Evidence: Saray Table \| Istanbul Kitchen |
| FAIL | Meta description | No meta description on the homepage. |
| FAIL | Hreflang alternates | 4 hreflang alternates found, 1 did not return HTTP 200: ar (404). Evidence: en http://127.0.0.1:4173/ -> 200; tr http://127.0.0.1:4173/tr/ -> 200; ar http://127.0.0.1:4173/ar/ -> 404; x-default http://127.0.0.1:4173/ -> 200 |
| FAIL | Internal links | Crawled 3 same-origin URLs (cap 60), 1 broken. Evidence: http://127.0.0.1:4173/menu-old.html -> 404 |
| FAIL | Contact call to action | No tel:, wa.me, or mailto: link on the homepage. Visitors have no one-tap way to reach the business. |
| WARN | Analytics tag | No analytics tag found (checked Google Analytics, Plausible, Vercel Web Analytics, Umami). The owner will have no visitor numbers after handover. |
| WARN | Sitemap | sitemap.xml returned HTTP 404. Search engines will have to discover pages on their own. |
| PASS | Robots file | robots.txt returned HTTP 200. |
| WARN | Image alt text | 2 of 2 homepage images have no alt text. Evidence: dish-kebab.svg; dish-soup.svg |
| WARN | Footer and copyright year | Footer present, but the copyright year is 2024, not 2026. A stale year makes a freshly handed-over site look abandoned. |
| PASS | Html lang attribute | Html lang attribute is "en". |
