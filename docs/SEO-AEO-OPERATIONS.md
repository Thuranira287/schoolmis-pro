# School MIS Pro SEO and AEO operations

## Public indexable URL

The public product page is:

- `https://schoolmis-pro.pages.dev/schools/`

The application sign-in shell at `/` is intentionally marked `noindex,follow`. It is an application entry point, not the public search landing page. Do not remove that directive unless the root is deliberately redesigned as a public marketing page.

## After the SEO pull request is approved and deployed

1. Open `https://schoolmis-pro.pages.dev/robots.txt` and confirm it returns HTTP 200 and references the sitemap.
2. Open `https://schoolmis-pro.pages.dev/sitemap.xml` and confirm the product page URL is present.
3. Open `https://schoolmis-pro.pages.dev/schools/` in a private browser window and confirm it returns HTTP 200 without requiring JavaScript or sign-in.
4. Add the Pages domain as a property in Google Search Console. Complete the ownership verification requested by Google.
5. Submit `https://schoolmis-pro.pages.dev/sitemap.xml` in Search Console.
6. Use URL Inspection for `https://schoolmis-pro.pages.dev/schools/`, run the live URL test, and request indexing when Google reports that the page is accessible.
7. Add the same site to Bing Webmaster Tools. Where available, import the verified Search Console property and submit the sitemap.
8. Recheck indexing and search performance after crawlers have revisited the page. Indexing and ranking are controlled by search engines and are not guaranteed by publishing a sitemap.

## Search intent and content quality

The product page is written for relevant searches such as:

- school management system in Kenya
- CBC school management software
- school MIS for Kenyan schools
- school attendance and learner records system
- CBC assessment, report cards and SBA tools

Keep future pages useful and specific. Publish original guides only where the product team can verify the curriculum, assessment and workflow details. Avoid thin keyword pages, repeated location pages, unsupported claims, fake testimonials, fabricated ratings or copied curriculum material.

## Answer-engine optimisation

- Keep important answers in visible HTML, not only in JavaScript-rendered widgets.
- Use descriptive headings and direct answers to genuine product questions.
- Keep FAQ structured data aligned with the visible FAQ content. Update both together.
- Keep SoftwareApplication and Organization structured data factual and consistent with the product and company pages.
- Do not add review stars, pricing, awards, certifications or customer counts unless independently substantiated.

## Lighthouse budgets

The pull-request workflow runs Lighthouse three times using its default mobile emulation. The minimum gates are:

| Category | Minimum |
| --- | ---: |
| Performance | 95 |
| Accessibility | 95 |
| Best Practices | 95 |
| SEO | 95 |

Review the uploaded Lighthouse report artifact for failing audits and opportunities. Prioritise real user experience and Core Web Vitals over chasing a perfect lab score. Re-run after material layout, asset, font or script changes.

## Canonical URL changes

The current canonical URL and sitemap use the Cloudflare Pages hostname. If a custom production domain is attached later, update the canonical URL, Open Graph URL/image host, JSON-LD URLs, robots sitemap URL and sitemap location together. Do not leave both hosts advertising themselves as canonical.

## Scope

This document concerns public web discoverability only. It does not authorise changes to authentication, tenant context, PostgreSQL RLS, production data or deployment configuration.
