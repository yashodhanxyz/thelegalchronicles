import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.js';
import { archiveFacetKey, readArchiveFacets, writeArchiveFacets, archivePageKey, readArchivePage, writeArchivePage } from '../src/archive-cache.js';

const base = 'https://thelegalchronicles.com/judgments/supreme-court/2025';
const request = path => new Request(path);

test('facet cache keys are bounded by archive scope, not search terms or pages', () => {
  const key = archiveFacetKey(request(base + '?q=example&page=2'), '2025');
  assert.equal(key.url, archiveFacetKey(request(base + '?judge=other'), '2025').url);
  assert.notEqual(key.url, archiveFacetKey(request(base), '2026').url);
  assert.notEqual(key.url, archiveFacetKey(request(base), '2025', '01').url);
  assert.equal(archiveFacetKey(request('http://localhost/judgments'), '2025'), null);
  assert.equal(archiveFacetKey(request('https://preview.workers.dev/judgments'), '2025'), null);
  assert.equal(archiveFacetKey(request(base), '9999'), null);
  assert.equal(archiveFacetKey(new Request(base, { headers: { authorization: 'Bearer test' } }), '2025'), null);
});

test('cache roundtrip contains only public facet fields and expires after five minutes', async () => {
  let stored;
  const cache = { put: async (key, value) => { stored = value.clone(); }, match: async () => stored.clone() };
  const key = archiveFacetKey(request(base), '2025');
  await writeArchiveFacets(cache, key,
    { results: [{ case_type: 'Civil', records: 5, secret: 'omit' }], meta: { rows_read: 123 } },
    { results: [{ slug: 'judge', name_source: 'Judge', records: 5, secret: 'omit' }] });
  assert.equal(stored.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(await readArchiveFacets(cache, key), {
    caseTypes: { results: [{ case_type: 'Civil', records: 5 }] },
    judges: { results: [{ slug: 'judge', name_source: 'Judge', records: 5 }] },
  });
  assert.equal(await readArchiveFacets({ match: async () => { throw Error('offline'); } }, key), null);
  assert.equal(await readArchiveFacets({ match: async () => Response.json({ wrong: true }) }, key), null);
});

test('page cache keys accept bounded canonical discovery URLs only', () => {
  assert.ok(archivePageKey(request(base)));
  assert.ok(archivePageKey(request(base + '?view=all&page=2')));
  assert.ok(archivePageKey(request(base + '/01?page=2')));
  assert.equal(archivePageKey(request(base + '?page=2')), null);
  assert.equal(archivePageKey(request(base + '?q=example')), null);
  assert.equal(archivePageKey(request(base + '?view=all&page=11')), null);
  assert.equal(archivePageKey(request(base + '/01?view=all')), null);
  assert.equal(archivePageKey(request(base + '/case-title-12345678')), null);
  assert.equal(archivePageKey(request('https://thelegalchronicles.com/api/v1/judgments')), null);
});

test('page cache retains complete HTML and rejects noindex and error responses', async () => {
  let stored;
  const cache = { put: async (key, value) => { stored = value.clone(); }, match: async () => stored?.clone() };
  const key = archivePageKey(request(base));
  const make = (status, robots) => new Response('<h1>Archive</h1>', {
    status, headers: { 'content-type': 'text/html', 'x-robots-tag': robots, 'cache-control': 'public, max-age=60' },
  });
  await writeArchivePage(cache, key, make(200, 'noindex, follow'));
  assert.equal(stored, undefined);
  await writeArchivePage(cache, key, make(503, 'index, follow'));
  assert.equal(stored, undefined);
  await writeArchivePage(cache, key, make(200, 'index, follow'));
  const hit = await readArchivePage(cache, key);
  assert.equal(hit.headers.get('cache-control'), 'public, max-age=60, s-maxage=60');
  assert.equal(await hit.text(), '<h1>Archive</h1>');
});

test('an anonymous warm archive request returns identical server HTML with zero D1 calls', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const entries = new Map();
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match: async key => entries.get(key.url)?.clone(),
    put: async (key, response) => { entries.set(key.url, response.clone()); },
  } } });
  let calls = 0;
  const env = { DB: {
    prepare() { return { bind() { return this; }, async all() { calls++; return { results: [{ period: '01', total: 2 }] }; } }; },
  } };
  try {
    const cold = await worker.fetch(request(base), env);
    assert.equal(cold.status, 200);
    assert.equal(cold.headers.get('x-tlc-cache'), 'miss');
    const html = await cold.text();
    assert.match(html, /January/);
    assert.match(html, /rel="canonical"/);
    assert.match(html, /application\/ld\+json/);
    assert.match(html, /Source: Supreme Court Reports/);
    assert.equal(calls, 1);
    const warm = await worker.fetch(request(base), env);
    assert.equal(warm.headers.get('x-tlc-cache'), 'hit');
    assert.equal(warm.headers.get('x-robots-tag'), cold.headers.get('x-robots-tag'));
    assert.equal(warm.headers.get('content-security-policy'), cold.headers.get('content-security-policy'));
    assert.equal(await warm.text(), html);
    assert.equal(calls, 1);
    const head = await worker.fetch(new Request(base, { method: 'HEAD' }), env);
    assert.equal(await head.text(), '');
    assert.equal(calls, 1);
    const cookie = await worker.fetch(new Request(base, { headers: { cookie: 'test=1' } }), env);
    assert.equal(cookie.status, 200);
    assert.equal(calls, 2);
    const internal = await worker.fetch(request('https://thelegalchronicles.com/__tlc-internal-cache/v1/archives/2025/all/facets'), env);
    assert.equal(internal.status, 404);
    assert.equal(internal.headers.get('cache-control'), 'no-store');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'caches', previous);
    else delete globalThis.caches;
  }
});

test('catalog cache hit skips both facet scans but keeps search and counts live', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const entries = new Map();
  const cache = {
    match: async key => entries.get(key.url)?.clone(),
    put: async (key, value) => { entries.set(key.url, value.clone()); },
  };
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: cache } });
  const batches = [];
  const env = { DB: {
    prepare(sql) { return { sql, values: [], bind(...values) { this.values = values; return this; } }; },
    async batch(statements) {
      batches.push(statements);
      return [{ results: [] }, { results: [{ total: 0 }] },
        ...(statements.length === 4 ? [{ results: [{ case_type: 'Civil', records: 5 }] },
          { results: [{ slug: 'judge', name_source: 'Judge Example', records: 3 }] }] : [])];
    },
  } };
  try {
    const cold = await worker.fetch(request(base + '?view=all'), env);
    assert.equal(cold.status, 200);
    assert.match(await cold.text(), /Judge Example/);
    assert.equal(batches[0].length, 4);
    assert.doesNotMatch(batches[0][0].sql, /LIKE|EXISTS/);
    assert.deepEqual(batches[0][0].values, [20, 0]);
    const warm = await worker.fetch(request(base + '?q=hello&judge=judge&case_type=Civil'), env);
    assert.equal(warm.status, 200);
    const html = await warm.text();
    assert.match(html, /Judge Example/);
    assert.match(html, /value="judge" selected/);
    assert.equal(warm.headers.get('x-robots-tag'), 'noindex, follow');
    assert.equal(batches[1].length, 2);
    assert.deepEqual(batches[1][0].values, ['%hello%', 'Civil', 'judge', 20, 0]);
    assert.deepEqual(batches[1][1].values, ['%hello%', 'Civil', 'judge']);
    assert.ok(batches[1].every(statement => statement.sql.includes("content_status = 'published'")));
    const local = await worker.fetch(request('http://localhost/judgments/supreme-court/2025?view=all'), env);
    assert.equal(local.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(batches[2].length, 4);
    assert.equal(entries.size, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'caches', previous);
    else delete globalThis.caches;
  }
});


test('segmented sitemap cache preserves XML and rejects non-XML or errors', async () => {
  const url = 'https://thelegalchronicles.com/sitemaps/judgments-2025.xml';
  const key = archivePageKey(request(url));
  assert.ok(key);
  assert.equal(archivePageKey(request(url + '?foo=bar')), null);
  assert.equal(archivePageKey(request('https://thelegalchronicles.com/sitemaps/judgments-9999.xml')), null);
  let stored;
  const cache = { put: async (_, response) => { stored = response.clone(); }, match: async () => stored?.clone() };
  await writeArchivePage(cache, key, new Response('error', { status: 503, headers: { 'content-type': 'application/xml' } }));
  await writeArchivePage(cache, key, new Response('<h1>error</h1>', { headers: { 'content-type': 'text/html' } }));
  assert.equal(stored, undefined);
  const xml = '<?xml version="1.0"?><urlset></urlset>';
  await writeArchivePage(cache, key, new Response(xml, { headers: { 'content-type': 'application/xml' } }));
  assert.equal(await (await readArchivePage(cache, key)).text(), xml);
});
