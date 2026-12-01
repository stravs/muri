import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const read = file => readFile(new URL(file, dist), 'utf8');
const origin = 'https://elektro-mh.si';
const pages = { sl: origin + '/', en: origin + '/en/' };
const policies = { sl: origin + '/zasebnost/', en: origin + '/en/privacy/' };
const alternates = { ...pages, 'x-default': pages.sl };

for (const [lang, canonical] of Object.entries(pages)) {
  test(`${lang}: indexable and shareable without JavaScript`, async () => {
    const html = await read(lang === 'sl' ? 'index.html' : 'en/index.html');
    assert.match(html, new RegExp(`<html lang="${lang}"[ >]`));
    assert(html.includes(`<link rel="canonical" href="${canonical}">`));
    for (const [code, url] of Object.entries(alternates)) {
      assert(html.includes(`<link rel="alternate" hreflang="${code}" href="${url}">`));
    }
    assert.equal(html.match(/<h1(?:[ >])/g)?.length, 1);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /<meta name="description" content="[^"]+">/);
    assert(!html.includes('noindex'));
    assert(html.includes(`href="${new URL(policies[lang]).pathname}"`));

    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    assert.equal(data['@type'], 'Electrician');
    assert.equal(data.url, pages.sl);
    assert.equal(data.address.addressLocality, 'Bled');
    assert.equal(data.image, `${origin}/share.jpg`);
    assert(html.includes(`<meta property="og:image" content="${data.image}">`));
    const hero = html.match(/<img[^>]+id="cabinet-preview"[^>]+>/)[0];
    assert.match(hero, /width="900" height="780"/);
    assert.match(hero, /fetchpriority="high"/);
  });
}

test('robots and sitemap advertise only canonical language pages', async () => {
  const robots = await read('robots.txt');
  assert(robots.includes(`Sitemap: ${origin}/sitemap.xml`));
  assert.doesNotMatch(robots, /^Disallow:\s*\//m);

  const sitemap = await read('sitemap.xml');
  const entries = [...sitemap.matchAll(/<url>\s*<loc>(.*?)<\/loc>([\s\S]*?)<\/url>/g)];
  assert.deepEqual(entries.map(([, url]) => url), [...Object.values(pages), ...Object.values(policies)]);
  for (const [, location, links] of entries) {
    const group = Object.values(pages).includes(location) ? pages : policies;
    for (const [code, url] of Object.entries({ ...group, 'x-default': group.sl })) {
      assert(links.includes(`hreflang="${code}" href="${url}"`));
    }
  }
});

test('both privacy policies link to each other and disclose Cloudflare and Gmail', async () => {
  for (const [lang, url] of Object.entries(policies)) {
    const path = new URL(url).pathname.slice(1);
    const html = await read(path + 'index.html');
    assert(html.includes(`<html lang="${lang}">`));
    assert(html.includes(`<link rel="canonical" href="${url}">`));
    for (const [code, alternate] of Object.entries(policies)) {
      assert(html.includes(`<link rel="alternate" hreflang="${code}" href="${alternate}">`));
    }
    assert(html.includes('https://www.cloudflare.com/privacypolicy/'));
    assert(html.includes('mailto:morenohodzic@gmail.com'));
    assert.doesNotMatch(html, /<script\b/);
  }
});
