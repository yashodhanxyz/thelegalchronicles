// Only shared, public, unfiltered aggregate options are cached. Never cache
// legal text, search terms, private review data, or errors in this namespace.
const TTL_SECONDS = 300;
const ORIGIN = 'https://thelegalchronicles.com';

function publicRequest(request) {
  return new URL(request.url).origin === ORIGIN && ['GET', 'HEAD'].includes(request.method)
    && !request.headers.has('authorization') && !request.headers.has('cookie');
}

export function archiveFacetKey(request, year, month) {
  if (!publicRequest(request)) return null;
  if (year && (!/^\d{4}$/.test(String(year)) || Number(year) < 1950 || Number(year) > 2100)) return null;
  if (month && (!year || !/^(0[1-9]|1[0-2])$/.test(month))) return null;
  return new Request(`${ORIGIN}/__tlc-internal-cache/v1/archives/${year || 'all'}/${month || 'all'}/facets`);
}

// Cache only a bounded set of anonymous discovery pages, not judgment bodies,
// articles, API responses, arbitrary searches or filtered URL combinations.
// Use their actual URL as the key so a correction can be purged by URL.
export function archivePageKey(request) {
  if (!publicRequest(request)) return null;
  const url = new URL(request.url);
  if (url.pathname === '/' || (url.pathname === '/sitemap.xml' || /^\/sitemaps\/(pages|articles|judges|judgments-(2025|2026))\.xml$/.test(url.pathname))) {
    return url.search ? null : new Request(url.href);
  }
  if (!/^\/judgments(?:\/supreme-court\/(?:19[5-9]\d|20\d\d|2100)(?:\/(?:0[1-9]|1[0-2]))?)?$/.test(url.pathname)) return null;
  const params = url.searchParams;
  if ([...params.keys()].some(key => key !== 'view' && key !== 'page')) return null;
  if (params.getAll('view').length > 1 || params.getAll('page').length > 1) return null;
  if (params.has('view') && params.get('view') !== 'all') return null;
  if (params.has('page') && !/^(?:[2-9]|10)$/.test(params.get('page'))) return null;
  const monthly = /\/\d{4}\/\d{2}$/.test(url.pathname);
  if (monthly && params.has('view') || !monthly && params.has('page') && !params.has('view')) return null;
  // Do not cache multiple spellings of the same query parameters.
  if (url.search !== '' && url.search !== '?view=all'
      && url.search !== `?page=${params.get('page')}`
      && url.search !== `?view=all&page=${params.get('page')}`) return null;
  return new Request(url.href);
}

export async function readArchivePage(cache, key) {
  if (!cache || !key) return null;
  try {
    const response = await cache.match(key);
    return response && cacheableArchivePage(key, response) ? response : null;
  } catch { return null; }
}

function cacheableArchivePage(key, response) {
  if (response.status !== 200 || response.headers.has('set-cookie')) return false;
  const isSitemap = /\.xml$/.test(new URL(key.url).pathname);
  if (isSitemap ? !response.headers.get('content-type')?.includes('application/xml')
    : response.headers.get('x-robots-tag') !== 'index, follow' || !response.headers.get('content-type')?.includes('text/html')) return false;
  return !/(?:private|no-store|no-cache)/i.test(response.headers.get('cache-control') || '');
}

export async function writeArchivePage(cache, key, response) {
  if (!cache || !key || !cacheableArchivePage(key, response)) return;
  try {
    const headers = new Headers(response.headers);
    // Short lifetime; never extend a legal discovery page through stale serving.
    headers.set('cache-control', 'public, max-age=60, s-maxage=60');
    await cache.put(key, new Response(response.body, { status: response.status, headers }));
  } catch { /* Rendering must still succeed if the optional cache fails. */ }
}

export async function readArchiveFacets(cache, key) {
  if (!cache || !key) return null;
  try {
    const response = await cache.match(key);
    if (!response || response.status !== 200) return null;
    const value = await response.json();
    if (!Array.isArray(value.caseTypes?.results) || !Array.isArray(value.judges?.results)) return null;
    return value;
  } catch {
    // A cache miss or outage must not prevent a live database read.
    return null;
  }
}

export async function writeArchiveFacets(cache, key, caseTypes, judges) {
  if (!cache || !key || !Array.isArray(caseTypes?.results) || !Array.isArray(judges?.results)) return;
  try {
    // Serialize only the columns needed for public filter options, not D1 metadata.
    const value = {
      caseTypes: { results: caseTypes.results.map(({ case_type, records }) => ({ case_type, records })) },
      judges: { results: judges.results.map(({ slug, name_source, records }) => ({ slug, name_source, records })) },
    };
    await cache.put(key, Response.json(value, { headers: { 'cache-control': `public, max-age=${TTL_SECONDS}` } }));
  } catch {
    // Cache writes are an optimization, not a required part of rendering.
  }
}
