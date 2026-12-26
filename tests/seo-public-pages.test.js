import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const landing = await readFile(new URL('../www/schools/index.html', import.meta.url), 'utf8');
const robots = await readFile(new URL('../www/robots.txt', import.meta.url), 'utf8');
const sitemap = await readFile(new URL('../www/sitemap.xml', import.meta.url), 'utf8');
const appShell = await readFile(new URL('../www/index.html', import.meta.url), 'utf8');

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
});

test('private application shell is not the SEO landing page', () => {
  assert.match(appShell, /<meta name="robots" content="noindex,follow">/);
  assert.match(appShell, /<title>School MIS Pro application sign in<\/title>/);
});

const redirects = await readFile(new URL('../www/_redirects', import.meta.url), 'utf8');
const legalPages = [
  ['about', 'about.html'],
  ['privacy-policy', 'privacy-policy.html'],
  ['terms-of-service', 'terms-of-service.html'],
  ['contact', 'contact.html'],
];

test('public brand uses the same app logo across the landing and legal pages', async () => {
  assert.match(landing, /src="\/icons\/icon-192\.png"/);
  for (const [, filename] of legalPages) {
    const page = await readFile(new URL(`../www/legal/${filename}`, import.meta.url), 'utf8');
    assert.match(page, /\.\.\/icons\/icon-192\.png/);
    assert.match(page, /name="robots" content="index,follow"/);
    assert.match(page, /rel="canonical"/);
  }
});

test('all public information pages are listed in the sitemap and have clean URL redirects', () => {
  for (const [slug, filename] of legalPages) {
    const canonicalPath = filename;
    assert.match(sitemap, new RegExp(`<loc>https:\\/\\/schoolmis-pro\\.pages\\.dev\\/legal\\/${canonicalPath}<\\/loc>`));
    assert.match(redirects, new RegExp(`^\\/${slug.replace('-policy','').replace('-of-service','')}\\/?\\s+\\/legal\\/${canonicalPath.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\$&')}\\s+301$`, 'm'));
  }
});
