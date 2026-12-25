# Free-tier public delivery

## Objective

Keep The Legal Chronicles on Workers Free while preserving complete semantic HTML,
stable canonical URLs, source fidelity, accessible reading and existing crawler policy.
Use 1 million D1 rows read per UTC day as an operational target, not a promise.
The actual free-plan caps (as of 26 December 2026) are 5 million D1 rows read/day,
100,000 writes/day, 500 MB maximum per database, 5 GB aggregate D1 storage, 100,000 dynamic Worker requests/day
and 20,000 static assets per Worker version. Monitor the dashboard as limits change.

## First release: query and edge-cache optimisation

- Migration 0010 defines optional partial indexes for published effective-decision-year and
  citation-year ordering. It neither changes identity nor publishes records. The Worker
  does not depend on these indexes. On 26 December the production database reported 641 MB,
  and D1 rejected CREATE INDEX due to the free-tier storage limit. Keep 0010 pending;
  do not fake its migration ledger entry or delete source content to make space.
- Listing SQL includes only active, bound search and filter predicates.
- The Cache API shares only public judge and case-type aggregate options for a
  year/month (or all years) for 300 seconds. Arbitrary searches and pagination
  share the same facet entry. Results and exact totals remain live.
- Anonymous canonical homepage, archive, bounded unfiltered pagination and
  segmented sitemap GET responses may be cached for 60 seconds. No query variants, private
  previews, credentials, noindex pages, failures, redirects, or judgment bodies
  are stored through this page cache. HEAD may reuse a cached GET without a body.
- Cache misses and cache errors fall back to existing server rendering. No
  stale-on-error content is supplied. A D1 failure remains a non-cacheable 503.
- Index migration and Worker deployment are separate production release steps.
  Apply the migration only after capacity is available, outside peak usage; building
  indexes adds storage and can consume D1 writes. Do not deploy an unrelated dirty working tree.

Cache API entries are best effort and data-centre-local, not guaranteed permanent
storage. Aggregate options can lag publication by up to five minutes while
record results and exact totals remain live. Existing HTTP caches may retain
successful responses for their declared TTL. For a publication correction or
withdrawal, purge affected public URLs and the affected facet keys globally
before declaring the correction complete. Facet keys have the form
`https://thelegalchronicles.com/__tlc-internal-cache/v1/archives/{year-or-all}/{month-or-all}/facets`.
The synthetic namespace is not publicly served by the Worker.
Never cache a legal body independently of its publication/withdrawal gate.

## Scope

Static judgment generation is deliberately out of scope. Retain the existing
server-rendered publication and concentrate on the measured read budget.

## Release gate and monitoring

Before enabling in production verify the actual deployed Worker matches local
source, compatibility with or without migration 0010, HTML/canonical/robots/sitemap parity, keyboard
and mobile discovery flow, screen-reader and no-JS reading, source fidelity,
cache hit/miss and error behaviour. Measure D1 rows-read metadata and dashboard
query fingerprints before/after over at least seven days, including cold-cache
and crawler traffic. Watch daily reads, writes, storage and Worker invocations;
target at most 20% of the read limit in normal conditions. Do not upgrade plans,
change crawler permissions or publish new records as part of this optimisation.

References:
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://developers.cloudflare.com/workers/reference/how-the-cache-works/
