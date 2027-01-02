import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const landing = await readFile(new URL('../www/schools/index.html', import.meta.url), 'utf8');
const robots = await readFile(new URL('../www/robots.txt', import.meta.url), 'utf8');
const sitemap = await readFile(new URL('../www/sitemap.xml', import.meta.url), 'utf8');
const appShell = await readFile(new URL('../www/index.html', import.meta.url), 'utf8');
const publicPages = ['about', 'privacy-policy', 'terms-of-service', 'contact'];
const legalPages = await Promise.all(publicPages.map(name => readFile(new URL('../www/legal/' + name + '.html', import.meta.url), 'utf8')));

test('public product page has crawlable metadata and a canonical URL', () => {
  assert.match(landing, /<title>[^<]{20,70}<\/title>/);
  assert.match(landing, /<meta name="description" content="[^"]{80,170}">/);
  assert.match(landing, /<link rel="canonical" href="https:\/\/schoolmis-pro\.pages\.dev\/schools\/">/);
  assert.match(landing, /<meta name="robots" content="index,follow/);
  assert.match(landing, /<h1>[^<]+<\/h1>/);
});

test('AEO structured data is valid JSON-LD with visible FAQ answers', () => {
  const match = landing.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'JSON-LD script exists');
  const data = JSON.parse(match[1]);
  const faq = data['@graph'].find(item => item['@type'] === 'FAQPage');
  const software = data['@graph'].find(item => item['@type'] === 'SoftwareApplication');
  assert.ok(faq);
  assert.ok(software);
  assert.ok(faq.mainEntity.length >= 5);
  for (const question of faq.mainEntity) {
    assert.ok(landing.includes(question.name), 'FAQ question is visible on the page');
    assert.ok(landing.includes(question.acceptedAnswer.text), 'FAQ answer is visible on the page');
  }
});

test('robots and sitemap expose the public product page', () => {
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Sitemap: https:\/\/schoolmis-pro\.pages\.dev\/sitemap\.xml/);
  assert.match(sitemap, /<loc>https:\/\/schoolmis-pro\.pages\.dev\/schools\/<\/loc>/);
  for (const name of publicPages) assert.ok(sitemap.includes('https://schoolmis-pro.pages.dev/legal/' + name + '.html'));
});

test('private application shell is not the SEO landing page', () => {
  assert.match(appShell, /<meta name="robots" content="noindex,follow">/);
  assert.match(appShell, /<title>School MIS Pro application sign in<\/title>/);
});

test('public repository overview contains no stale internal documentation links', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /School MIS Pro/);
  assert.match(readme, /Privacy Policy/);
  assert.doesNotMatch(readme, /docs\/SEO-AEO-OPERATIONS|docs\/deployment\/cloudflare-pages|server\/README|PRODUCTION_MIGRATION/i);
  await assert.rejects(readFile(new URL('../server/db/migrations/README-20261129.txt', import.meta.url)));
});

test('public legal pages are crawlable and use the shared product logo', () => {
  for (const page of legalPages) {
    assert.ok(page.includes('<meta name="robots" content="index,follow">'));
    assert.ok(page.includes('src="/assets/logo.png"'));
    assert.ok(page.includes('href="/schools/"'));
  }
});

test('application login uses the shared product logo', async () => {
  const app = await readFile(new URL('../www/ui/app.js', import.meta.url), 'utf8');
  const logoUrl = new URL('assets/logo.png', new URL('../www/index.html', import.meta.url));
  await readFile(logoUrl);
  assert.ok(app.includes('src="assets/logo.png"'));
  assert.ok(!app.includes('src="/assets/logo.png"'));
  assert.ok(!app.includes('icons/icon-192.png'));
  assert.ok(!app.includes('login-mark'));
});


test('public brand and legal pages use the application logo asset', async () => {
  await readFile(new URL('../www/assets/logo.png', import.meta.url));
  assert.match(landing, /src="\/assets\/logo\.png(?:\?[^"]*)?"/);
  assert.match(landing, /srcset="\/icons\/48x48\.png 48w, \/icons\/96x96\.png 96w"/);
  assert.ok(landing.includes('sizes="44px" width="48" height="48"'));
  assert.ok(landing.includes('href="/assets/logo.png" type="image/png"'));
  assert.ok(appShell.includes('href="assets/logo.png" type="image/png"'));
  for (const page of legalPages) {
    assert.ok(page.includes('src="/assets/logo.png"'));
    assert.ok(page.includes('href="/assets/logo.png" type="image/png"'));
  }
});
test('about page identifies Almark Tech Solutions and its published service areas', async () => {
  const about = await readFile(new URL('../www/legal/about.html', import.meta.url), 'utf8');
  assert.match(about, /Almark Tech Solutions/);
  assert.match(about, /Your Tech Partner/);
  assert.match(about, /website and mobile application development/);
  assert.doesNotMatch(about, /\[SHORT COMPANY BACKGROUND/);
});





test('login and public product pages use consistent developer footer attribution', async () => {
  const app = await readFile(new URL('../www/ui/app.js', import.meta.url), 'utf8');
  assert.ok(landing.includes('School MIS Pro · Developed by <a href="https://almarktechsolutions.co.ke/"'));
  assert.ok(app.includes('School MIS Pro · Developed by <a href="https://almarktechsolutions.co.ke/"'));
  assert.ok(!app.includes('All rights reserved.'));
  for (const path of ['/legal/about.html', '/legal/privacy-policy.html', '/legal/terms-of-service.html', '/legal/contact.html']) {
    assert.ok(landing.includes(path), 'public footer includes ' + path);
    assert.ok(app.includes(path), 'login footer includes ' + path);
  }
});

test('public privacy policy explains safeguards without exposing implementation details', () => {
  const privacy = legalPages[publicPages.indexOf('privacy-policy')];
  assert.match(privacy, /Who is responsible for personal information/);
  assert.match(privacy, /Information the Service may handle/);
  assert.match(privacy, /Safeguarding information/);
  assert.match(privacy, /Retention and deletion/);
  assert.match(privacy, /Privacy rights and requests/);
  for (const disclosurePattern of [
    /database[- ]row access policies/i,
    /multi[- ]school data isolation/i,
    /\b[A-Z]{2,}(?:-\d{2,}|\d{1,})\b/,
    /\b\d{4,}\s+iterations?\b/i,
    /per[- ]school (?:encryption )?key/i,
    /account lockout thresholds?/i
  ]) {
    assert.ok(!disclosurePattern.test(privacy), 'public policy omits implementation-level security detail');
  }
});

test('public company and legal pages are complete and consistent', async () => {
  const about = legalPages[publicPages.indexOf('about')];
  const privacy = legalPages[publicPages.indexOf('privacy-policy')];
  const terms = legalPages[publicPages.indexOf('terms-of-service')];
  const contact = legalPages[publicPages.indexOf('contact')];
  const termsSource = await readFile(new URL('../docs/legal/TERMS-OF-SERVICE.md', import.meta.url), 'utf8');
  const aboutSource = await readFile(new URL('../docs/legal/ABOUT.md', import.meta.url), 'utf8');
  const contactSource = await readFile(new URL('../docs/legal/CONTACT.md', import.meta.url), 'utf8');

  assert.match(about, /Built for Kenyan schools/);
  assert.match(about, /offline-first approach/);
  assert.match(contact, /support@almarktechsolutions\.co\.ke/);
  assert.match(contact, /almarktechs@gmail\.com/);
  assert.match(privacy, /support@almarktechsolutions\.co\.ke/);
  assert.match(terms, /support@almarktechsolutions\.co\.ke/);
  assert.match(terms, /Last updated: 2 January 2027/);
  assert.match(terms, /current prices are displayed in the Service/);
  assert.match(terms, /refund or billing adjustment will be handled in accordance with the applicable agreement and Kenyan law/);
  assert.doesNotMatch(terms, /KES 1,000 per month|KES 2,000 per month|12 months preceding the claim|30 days' written notice|fees are non-refundable/i);
  assert.doesNotMatch(termsSource, /KES 1,000 per month|KES 2,000 per month|12 months preceding the claim|30 days' written notice|fees are non-refundable/i);
  assert.match(termsSource, /Last updated:\*\* 2 January 2027/);
  assert.match(aboutSource, /Your Tech Partner/);
  assert.match(contactSource, /support@almarktechsolutions\.co\.ke/);
  for (const page of [terms, termsSource]) {
    assert.doesNotMatch(page, /\[[A-Z][^\]]*\]/);
    assert.doesNotMatch(page, /internal review draft|business registration pending/i);
  }
});
