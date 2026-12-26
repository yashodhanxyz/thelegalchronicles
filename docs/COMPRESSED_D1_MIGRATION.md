# Lossless D1 storage migration (free plan)

Compress the duplicated source/render document payloads, not the original PDFs. Gzip is a storage codec only; SHA-256, decoded byte counts, metadata, source identifiers, URLs, publication state and PDF bytes must remain identical. The Worker supports both legacy identity and gzip documents, including legacy databases with no codec column. New ingestion remains identity by default; periodically assess storage, and never replay raw chunks into compressed documents. The historical reviewed importer deliberately refuses compressed databases.

## Private production procedure

1. Freeze publication/ingestion and take a full D1 export (including withheld data), only with owner approval in a low-traffic window. Export can block database requests. Keep all artifacts in a private, gitignored directory. Never commit/publish the export, import, SQLite copies or manifest.
2. From the release branch, run:
   ```sh
   umask 077
   mkdir -p .wrangler/private-d1
   chmod 700 .wrangler/private-d1
   npx wrangler whoami
   npx wrangler d1 export the-legal-chronicles --remote --output .wrangler/private-d1/production.sql
   python3 scripts/prepare-compressed-d1.py prepare .wrangler/private-d1/production.sql .wrangler/private-d1/replacement
   ```
3. Inspect the private manifest; require all parity checks and ample storage headroom (target 450 MB, hard stop 500 MB). Local SQLite size is an estimate; Cloudflare must confirm the actual storage size. Check account-level database count, storage and daily reads/writes before creating/importing. Use a new empty D1 named the-legal-chronicles-compressed; leave the current bound DB untouched. If quota is too low, wait for reset. Never use a stale local fixture as production data.
4. Create the new free database only when the verified export is ready. Import the prepared SQL into that new DB, then export it privately and check:
   ```sh
   npx wrangler d1 create the-legal-chronicles-compressed
   npx wrangler d1 execute the-legal-chronicles-compressed --remote --file .wrangler/private-d1/replacement/compressed-import.sql
   npx wrangler d1 export the-legal-chronicles-compressed --remote --output .wrangler/private-d1/replacement/staging.sql
   python3 scripts/prepare-compressed-d1.py verify .wrangler/private-d1/replacement/staging.sql .wrangler/private-d1/replacement/manifest.json .wrangler/private-d1/replacement/staging-verified.sqlite
   ```
5. Only after real staging verification, test the codec Worker with the replacement database in an access-controlled staging context. Test raw server responses for judgment, archive, sitemap and PDF routes, canonical/robots/status, unavailable records, HTML/PDF parity, CPU and error metrics. Do not expose unpublished records. Verify source database has not changed since export (keep writes frozen). Account-wide quota is shared with staging.
6. Update the tracked Wrangler production DB binding to the verified replacement UUID and deploy the codec-enabled Worker atomically, preserving custom domains and assets. Confirm active deployment, actual D1 storage, live raw HTML and public PDF responses. Observe reads/writes and CPU. Roll back to the previous deployment and existing DB if any failure occurs. Unfreeze ingestion only once cutover is verified; after new writes, rollback requires reconciliation. Keep original DB and private backup until retention/removal receives separate approval.

Do not apply migration 0010 or recompress the oversized live DB in place. This change does not upgrade the Cloudflare plan, change crawler policy, create static judgment pages or alter the legal content.
