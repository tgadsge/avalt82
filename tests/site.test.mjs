import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, config} from '../server.mjs';

async function start(env = {}) {
  const s = createServer(config({PORT: '0', ...env}));
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  return {s, base: `http://127.0.0.1:${s.address().port}`};
}

test('serves the shop, legal pages and health check with security headers', async () => {
  const {s, base} = await start();
  try {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/web\.telegram\.org/);
    const html = await home.text();
    assert.match(html, /JEF-TECH SOLAR ENERGY/);
    assert.match(html, /tel:\+2347067797669/);
    assert.match(html, /t\.me\/jeftechsolarenergy/);
    for (const p of ['/privacy', '/privacy.html', '/terms', '/terms.html', '/imprint', '/imprint.html', '/favicon.svg', '/site.json']) assert.equal((await fetch(base + p)).status, 200, p);
    const privacy = await (await fetch(base + '/privacy.html')).text();
    assert.match(privacy, /Nigeria Data Protection Act 2023/);
    assert.match(privacy, /NDPC/);
    assert.match(await (await fetch(base + '/terms.html')).text(), /Returns and refunds/);
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), {ok: true});
  } finally { s.close(); }
});

test('blocks unknown files and other methods', async () => {
  const {s, base} = await start();
  try {
    for (const p of ['/server.mjs', '/../server.mjs', '/package.json', '/bot/worker.mjs', '/nope']) assert.equal((await fetch(base + p)).status, 404, p);
    assert.equal((await fetch(base + '/', {method: 'POST'})).status, 405);
  } finally { s.close(); }
});

test('robots and sitemap follow JEF_ALLOW_INDEXING', async () => {
  let t = await start();
  try { assert.match(await (await fetch(t.base + '/robots.txt')).text(), /Disallow: \//); } finally { t.s.close(); }
  t = await start({JEF_ALLOW_INDEXING: 'true', JEF_PUBLIC_ORIGIN: 'https://jef.example'});
  try {
    assert.match(await (await fetch(t.base + '/robots.txt')).text(), /Sitemap: https:\/\/jef\.example\/sitemap\.xml/);
    assert.match(await (await fetch(t.base + '/sitemap.xml')).text(), /https:\/\/jef\.example\/privacy\.html/);
  } finally { t.s.close(); }
});
