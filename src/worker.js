import { archiveFacetKey, readArchiveFacets, writeArchiveFacets, archivePageKey, readArchivePage, writeArchivePage } from './archive-cache.js';
import { judgmentParagraphAnchors } from './judgment-paragraphs.js';
import { articleCitationTokens } from './article-citations.js';
import { articleParagraphTargets } from './data/article-paragraph-targets.generated.js';
import { articleExpansion } from './data/article-expansion.generated.js';
import { authorProfile, correctionsEmail, editorialPolicySections } from './data/publication.js';
import { jsonLd, pageGraph } from './seo.js';
import { articleImages } from './data/article-images.generated.js';
import { articleDrafts } from './data/article-drafts.generated.js';
import { displayCaseTitle } from './display-title.js';
const JUDGMENTS_ARCHIVE = '/judgments';
const COURT_CATALOG = '/judgments/supreme-court/2026';
const MONTH_NAMES = Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month, 1))));
function judgmentPath(record) {
  if (!record.public_id) return `/judgments/${encodeURIComponent(record.slug)}`;
  const name = record.slug.replace(/-[a-z0-9]{8}$/, '').replace(/-\d{4}-insc-\d+$/, '');
  return `/judgments/supreme-court/${record.decision_year || record.source_citation_year}/${encodeURIComponent(name)}-${record.public_id}`;
}
async function judgmentPdf(request, env, publicId) {
  const { results } = await env.DB.prepare(`
    SELECT j.neutral_citation, c.payload_base64
    FROM judgments j JOIN judgment_pdf_chunks c ON c.judgment_id = j.id
    WHERE j.public_id = ?1 AND (j.content_status = 'published' OR ?2 = 1)
      AND EXISTS (SELECT 1 FROM judgment_pdf_chunks start WHERE start.judgment_id = j.id AND start.chunk_index = 0)
    ORDER BY c.chunk_index
  `).bind(publicId, Number(isLocalArticleReview(request))).all();
  if (!results.length) return new Response("PDF not found", { status: 404 });

  const chunks = results.map(({ payload_base64 }) =>
    Uint8Array.from(atob(payload_base64), (character) => character.charCodeAt(0)));
  const filename = results[0].neutral_citation.replace(/[^A-Za-z0-9]+/g, "-");
  return new Response(request.method === "HEAD" ? null : new Blob(chunks), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}.pdf"`,
      "Content-Length": String(chunks.reduce((total, chunk) => total + chunk.length, 0)),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
async function canonicalJudgment(request, env, publicId, year) {
  const record = await env.DB.prepare('SELECT slug, public_id, decision_year, source_citation_year, content_status FROM judgments WHERE public_id = ?1 LIMIT 1').bind(publicId).first();
  if (!record || String(record.decision_year || record.source_citation_year) !== year || (record.content_status !== 'published' && !isLocalArticleReview(request))) return new Response('Judgment not found', {status:404,headers:{'X-Robots-Tag':'noindex, nofollow'}});
  const path = judgmentPath(record);
  if (new URL(request.url).pathname !== path) return Response.redirect(new URL(path, request.url).href,308);
  return judgmentDetail(record.slug,env,null,isLocalArticleReview(request));
}
import { judgePortraits } from './data/judge-portraits.generated.js';

const SITE_NAME = "The Legal Chronicles";
const SITE_ORIGIN = "https://thelegalchronicles.com";
const PAGE_SIZE = 20;
const RELEASE_DATE = "2026-10-14";
const PUBLICATION_POLICY_UPDATED = "2026-12-19";
// Hold articles whose source completeness or currentness check is unresolved.
const PUBLIC_ARTICLE_IDS = new Set([
  "c52b4f45", "c81c0290", "3d50b31a", "4766179a", "bf43e767",
  "3611705e", "c936c42b", "25a347b5", "f70f6467", "065a4f9b",
  "0481ad70", "e1bdf2c2", "271f82b2", "ab806c21", "fb7b3020",
  "92c69e3b", "c672bd54",
]);
const publicArticles = Object.freeze(articleDrafts.filter((article) => PUBLIC_ARTICLE_IDS.has(article.id)));
const pilotDocumentsByCitation = new Map();

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function integerParam(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function htmlResponse(body, status = 200, robots = "index, follow") {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60, s-maxage=300, stale-while-revalidate=86400",
      "content-security-policy": "default-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "x-robots-tag": robots,
    },
  });
}

function jsonResponse(value, status = 200) {
  return Response.json(value, {
    status,
    headers: {
      "cache-control": "public, max-age=60, s-maxage=300, stale-while-revalidate=86400",
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

function textResponse(value, contentType, cacheControl = "public, max-age=300") {
  return new Response(value, {
    headers: {
      "cache-control": cacheControl,
      "content-type": contentType,
      "x-content-type-options": "nosniff",
    },
  });
}

function bodyless(response) {
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function searchIcon() {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="6.5"></circle><path d="m16 16 4.25 4.25"></path></svg>`;
}

function breadcrumbItem(name, path) {
  return { name, url: new URL(path, SITE_ORIGIN).href };
}

function pageBreadcrumbs(canonical, title, currentLabel) {
  const url = new URL(canonical);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const items = [breadcrumbItem('Home', '/')];
  if (path === '/') return items;

  const label = currentLabel || title.split(` | ${SITE_NAME}`)[0];
  const judgment = path.match(/^\/judgments\/supreme-court\/(\d{4})(?:\/(0[1-9]|1[0-2]))?$/);
  if (path === JUDGMENTS_ARCHIVE || judgment) {
    items.push(breadcrumbItem('Judgments', JUDGMENTS_ARCHIVE));
    if (judgment) {
      const [, year, month] = judgment;
      items.push(breadcrumbItem(year, archiveYearPath(year)));
      if (month) items.push(breadcrumbItem(MONTH_NAMES[Number(month) - 1], `${archiveYearPath(year)}/${month}`));
    }
    if (url.searchParams.get('view') === 'all') {
      items.push(breadcrumbItem('All judgments', path + '?view=all'));
    }
    const page = Number(url.searchParams.get('page') || 1);
    if (page > 1) items.push(breadcrumbItem(`Page ${page}`, canonical));
    else items[items.length - 1].url = canonical;
    return items;
  }
  if (path.startsWith('/articles/')) items.push(breadcrumbItem('Articles', '/articles'));
  if (path.startsWith('/judges/supreme-court/')) items.push(breadcrumbItem('Supreme Court judges', '/judges/supreme-court'));
  items.push(breadcrumbItem(label, canonical));
  return items;
}

function judgmentRecordBreadcrumbs(record, canonical) {
  const year = String(record.decision_year || record.source_citation_year || '');
  const items = [breadcrumbItem('Home', '/'), breadcrumbItem('Judgments', JUDGMENTS_ARCHIVE)];
  if (/^\d{4}$/.test(year)) {
    const yearPath = archiveYearPath(year);
    items.push(breadcrumbItem(year, yearPath));
    const date = /^([0-9]{4})-(0[1-9]|1[0-2])-/.exec(record.decision_date_iso || '');
    if (date && date[1] === year) items.push(breadcrumbItem(MONTH_NAMES[Number(date[2]) - 1], `${yearPath}/${date[2]}`));
  }
  items.push(breadcrumbItem(displayCaseTitle(record.title_source), canonical));
  return items;
}

function renderBreadcrumbBar(items) {
  return `<nav class="site-breadcrumbs" aria-label="Breadcrumb"><ol>${items.map(({ name, url }, index) => {
    const separator = index ? '<span class="breadcrumb-separator" aria-hidden="true">/</span>' : '';
    const label = escapeHtml(name);
    const current = index === items.length - 1;
    const destination = new URL(url);
    return `<li>${separator}${current ? `<span aria-current="page">${label}</span>` : `<a href="${escapeHtml(destination.pathname + destination.search)}">${label}</a>`}</li>`;
  }).join('')}</ol></nav>`;
}

function pageShell({ title, description, canonical, robots = "index, follow", current = "", content, article, image, person, breadcrumbs, breadcrumbLabel }) {
  const socialImage = new URL(image?.src || '/social-card.png', canonical).href;
  const trail = breadcrumbs?.length ? breadcrumbs : pageBreadcrumbs(canonical, title, breadcrumbLabel);
  const graph = pageGraph({title,description,canonical,article,image,person,breadcrumbs: trail.length > 1 ? trail : []});
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="${escapeHtml(robots)}">
    <meta name="theme-color" content="#171713">
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}">
    <link rel="canonical" href="${escapeHtml(canonical)}">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
    <meta property="og:site_name" content="${SITE_NAME}">
    <meta property="og:type" content="${article ? 'article' : 'website'}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:url" content="${escapeHtml(canonical)}">
    <meta property="og:image" content="${escapeHtml(socialImage)}">
    <meta property="og:image:alt" content="${escapeHtml(image?.alt || 'The Legal Chronicles — independent legal publishing')}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(title)}">
    <meta name="twitter:description" content="${escapeHtml(description)}">
    <meta name="twitter:image" content="${escapeHtml(socialImage)}">
    <meta name="twitter:image:alt" content="${escapeHtml(image?.alt || 'The Legal Chronicles — independent legal publishing')}">
    <script type="application/ld+json">${jsonLd(graph)}</script>
    <link rel="stylesheet" href="/catalog.css?v=20261219-breadcrumbs-3">
  </head>
  <body>
    <a class="skip-link" href="#main">Skip to main content</a>
    <header class="site-header">
      <a class="wordmark" href="/">${SITE_NAME}</a>
      <nav aria-label="Primary navigation">
        <a${current === "judgments" ? ` aria-current="page"` : ""} href="${JUDGMENTS_ARCHIVE}">Judgments</a>
        <a href="/articles">Articles</a>
        <a href="/judges/supreme-court">Judges</a>
        <a href="/#about">About</a>
      </nav>
      <details class="site-search">
        <summary aria-label="Open search">${searchIcon()}<span class="visually-hidden">Search judgments</span></summary>
        <form action="${JUDGMENTS_ARCHIVE}" method="get" role="search">
          <label for="site-search">Search judgments</label>
          <div>
            <input id="site-search" type="search" name="q" placeholder="Case name, citation or number" autocomplete="off">
            <button type="submit">Search</button>
          </div>
        </form>
      </details>
    </header>
    ${renderBreadcrumbBar(trail)}
    ${content}
    <footer class="site-footer">
      <div class="footer-main">
        <div id="about" class="footer-identity"><a class="footer-wordmark" href="/">${SITE_NAME}</a><p>Original judgments. Clearer understanding.</p><p class="footer-description">A free, independent legal publication connecting the public record with accessible explanations.</p></div>
        <nav class="footer-navigation" aria-label="Footer navigation"><h2>Explore</h2><a href="${JUDGMENTS_ARCHIVE}">Judgments</a><a href="/articles">Articles</a><a href="/judges/supreme-court">Judges</a><a href="/authors/${authorProfile.slug}">About the author</a><a href="/editorial-policy">Editorial policy</a><a href="/corrections">Corrections</a></nav>
        <div class="footer-source"><h2>The record comes first</h2><p>Our explanations sit alongside the law. For the Court’s reasoning and directions, always consult the original judgment.</p><a href="${JUDGMENTS_ARCHIVE}">Explore the judgment archive</a></div>
      </div>
      <div class="footer-bottom"><p>© 2026 ${SITE_NAME}</p><p>Independent legal publishing · Free to read</p></div>
    </footer>
  </body>
</html>`;
}

function notFoundPage(url) {
  const content = `<main id="main" tabindex="-1" class="message-page not-found-page">
    <p class="publication-eyebrow">404 · Page not found</p>
    <h1>We couldn’t find this page.</h1>
    <p>The address may be incorrect, or the page may have moved or been removed.</p>
    <section aria-labelledby="not-found-search-heading">
      <h2 id="not-found-search-heading">Find a judgment</h2>
      <form action="${JUDGMENTS_ARCHIVE}" method="get" role="search" aria-label="Find a judgment">
        <label for="not-found-search">Search judgments</label>
        <p id="not-found-search-help">Enter a case name, citation or case number.</p>
        <div class="not-found-search-controls"><input id="not-found-search" name="q" type="search" aria-describedby="not-found-search-help" autocomplete="off"><button type="submit">Search judgments</button></div>
      </form>
    </section>
    <nav aria-label="Find your way"><ul><li><a href="${COURT_CATALOG}">Browse Supreme Court judgments from 2026</a></li><li><a href="/">Go to the homepage</a></li></ul></nav>
  </main>`;
  return htmlResponse(pageShell({title:`Page not found | ${SITE_NAME}`,description:'Find a judgment or return to The Legal Chronicles homepage.',canonical:SITE_ORIGIN + url.pathname,robots:'noindex, follow',breadcrumbs:[breadcrumbItem('Home','/'),breadcrumbItem('Page not found',url.pathname)],content}).replace('</head>', '<link rel="stylesheet" href="/not-found.css?v=20261016"></head>'),404,'noindex, follow');
}

function formatDate(value) {
  if (!value) return "Date unavailable";
  const [year, month, day] = value.split("-");
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${year}-${month}-${day}T00:00:00Z`));
}

function dateParts(value) {
  if (!value) return { month: "—", day: "—", label: "Date unavailable" };
  const date = new Date(`${value}T00:00:00Z`);
  return {
    month: new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(date),
    day: new Intl.DateTimeFormat("en-IN", { day: "2-digit", timeZone: "UTC" }).format(date),
    label: formatDate(value),
  };
}

const judgmentSectionIds = {
  "Issues-for-Consideration_Heading": "issue",
  Headnote_Heading: "headnotes",
  Act_Heading: "acts",
  Keywords_Heading: "keywords",
  "Case-Cited_Heading": "case-law",
  "Apeal-1_Heading": "origin",
  "Advocatees-Appeared_Heading": "appearances",
  Judgment_Heading: "judgment",
};

function renderJudgmentBlocks(blocks, {paragraphPrefix = "karol-p", extendedNumbering = false} = {}) {
  const usedIds = new Set();
  const paragraphAnchors = judgmentParagraphAnchors(blocks, paragraphPrefix, {extendedNumbering});
  const footnoteBacklinks = new Map(blocks.flatMap(block => (block.footnoteReferences || []).map(reference => [reference.targetId, reference.backlinkId])));
  const renderText = (block, start = 0) => {
    const references = [...(block.footnoteReferences || [])].sort((a, b) => a.offset - b.offset);
    const inlineRanges = block.inlineRanges || [];
    const applyInlineStyles = (value, activeRanges) => {
      const kinds = new Set(activeRanges.map((range) => range.kind));
      let output = escapeHtml(value);
      if (kinds.has("underline") || kinds.has("strong-underline")) {
        output = `<span class="judgment-source-underline">${output}</span>`;
      }
      if (kinds.has("emphasis") || kinds.has("strong-emphasis")) {
        output = `<em>${output}</em>`;
      }
      if (kinds.has("strong") || kinds.has("strong-emphasis") || kinds.has("strong-underline")) {
        output = `<strong>${output}</strong>`;
      }
      return output;
    };
    const renderRange = (start) => {
      const boundaries = new Set([start, block.text.length]);
      for (const range of inlineRanges) {
        if (range.end <= start) continue;
        boundaries.add(Math.max(start, range.start));
        boundaries.add(range.end);
      }
      for (const reference of references) {
        if (reference.offset < start) continue;
        boundaries.add(reference.offset);
        boundaries.add(reference.offset + reference.number.length);
      }
      const offsets = [...boundaries].sort((a, b) => a - b);
      const segments = [];
      for (let index = 0; index < offsets.length - 1; index += 1) {
        const from = offsets[index];
        const to = offsets[index + 1];
        if (to <= from) continue;
        const value = block.text.slice(from, to);
        const activeRanges = inlineRanges.filter((range) => range.start <= from && range.end >= to);
        const styledValue = applyInlineStyles(value, activeRanges);
        const reference = references.find(
          (item) => item.offset === from && item.offset + item.number.length === to,
        );
        segments.push(reference
          ? `<a class="judgment-footnote-reference" id="${escapeHtml(reference.backlinkId)}" href="#${escapeHtml(encodeURIComponent(reference.targetId))}" aria-label="Footnote ${escapeHtml(reference.number)}"><sup>${styledValue}</sup></a>`
          : styledValue);
      }
      return segments.join("");
    };

    if (start === 0 && block.paragraphMarker && block.text.startsWith(block.paragraphMarker)) {
      const anchor = paragraphAnchors.get(block);
      const paragraphAnchor = anchor ? ` id="${anchor.id}" tabindex="-1"` : "";
      return `<span${paragraphAnchor} class="judgment-paragraph-number">${escapeHtml(block.paragraphMarker)}</span> ${renderRange(block.paragraphMarker.length)}`;
    }
    return renderRange(start);
  };

  return blocks.map((block) => {
    if (block.type === "rule") return `<hr class="judgment-rule">`;
    const text = renderText(block);
    const sourceId = judgmentSectionIds[block.className];
    const resultId = block.className.startsWith("Result-of-the-Case") || /^Result of the case\s*:/iu.test(block.text) ? "result" : null;
    const preferredId = sourceId || resultId;
    const id = preferredId && !usedIds.has(preferredId) ? preferredId : null;
    if (id) usedIds.add(id);
    const idAttribute = id ? ` id="${id}" tabindex="-1"` : "";

    if (block.type === "heading") {
      return `<h2${idAttribute} class="judgment-section-heading">${text}</h2>`;
    }
    if (block.className === "Heading-1") {
      return `<h3 class="judgment-subheading">${text}</h3>`;
    }
    const quoteLevel = block.className.match(/^Judgement-Q([1-3])/u)?.[1];
    if (block.type === "quote" || quoteLevel) {
      return `<blockquote class="judgment-quote${quoteLevel ? ` judgment-quote-level-${quoteLevel}` : ""}">${text}</blockquote>`;
    }
    if (block.className === "Footnote" || block.type === "footnotes") {
      if (block.footnote) {
        const footnoteBody = renderText(block, block.footnote.number.length);
        const backlinkId = footnoteBacklinks.get(block.footnote.id);
        const number = backlinkId
          ? `<a class="judgment-footnote-backlink" href="#${escapeHtml(encodeURIComponent(backlinkId))}" aria-label="Return to footnote reference ${escapeHtml(block.footnote.number)}">${escapeHtml(block.footnote.number)}</a>`
          : escapeHtml(block.footnote.number);
        return `<p class="judgment-footnote" id="${escapeHtml(block.footnote.id)}" tabindex="-1">${number}${footnoteBody}</p>`;
      }
      return `<p class="judgment-footnote">${text}</p>`;
    }
    if (resultId) {
      return `<p${idAttribute} class="judgment-result">${text}</p>`;
    }
    if (block.className === "Author-Name") {
      return `<p class="judgment-author">${text}</p>`;
    }
    const paragraphLevel = block.className.match(/^Judgement_L([2-3])/u)?.[1];
    const sourceClass = block.className.startsWith("Centre")
      ? " judgment-centered"
      : block.className === "Emphasis"
        ? " judgment-emphasis"
        : paragraphLevel
          ? ` judgment-paragraph-level-${paragraphLevel}`
          : "";
    return `<p class="judgment-paragraph${sourceClass}">${text}</p>`;
  }).join("");
}

const judgmentSectionLabels = {
  issue: "Issue for consideration",
  headnotes: "Headnotes",
  "case-law": "Case law cited",
  acts: "Acts",
  keywords: "Keywords",
  origin: "Case arising from",
  appearances: "Appearances",
  judgment: "Judgment",
  result: "Result",
};

function judgmentContents(blocks) {
  const sectionIds = [];
  for (const block of blocks) {
    const sectionId = judgmentSectionIds[block.className]
      || (block.className.startsWith("Result-of-the-Case") || /^Result of the case\s*:/iu.test(block.text) ? "result" : null);
    if (sectionId && !sectionIds.includes(sectionId)) sectionIds.push(sectionId);
  }
  if (!sectionIds.length) return "";
  return `<nav class="split-contents" aria-label="Judgment sections">
    <h2>In this judgment</h2>
    <ol>${sectionIds.map((sectionId) => `<li><a href="#${sectionId}">${escapeHtml(judgmentSectionLabels[sectionId])}</a></li>`).join("")}</ol>
  </nav>`;
}

function kptclConcurrenceSupplement() {
  const source = articleDrafts.find((article) => article.id === "417b8667")?.officialSource;
  if (!source) return "";
  return `<section id="kptcl-concurrence" class="content-notice" aria-labelledby="kptcl-concurrence-title"><h3 id="kptcl-concurrence-title">Separate concurring opinion — Justice Nongmeikapam Kotiswar Singh</h3><p>The preserved SCR HTML capture ends with Justice Sanjay Karol’s opinion. The official Supreme Court PDF contains a separate 19-page concurrence, beginning at PDF page 14. That opinion is not reproduced in this SCR text view. This source guide provides attribution and links into the official PDF; it is not a transcript of the missing opinion.</p><p><a href="${escapeHtml(source.url)}" rel="external">Open the complete official judgment PDF (32 pages)</a></p><ul>${source.paragraph_pages.map((item) => `<li><a href="${escapeHtml(source.url)}#page=${item.page}" rel="external">${escapeHtml(item.label)}</a></li>`).join("")}</ul><p>Publication remains withheld until the missing opinion is available in a complete, fidelity-checked accessible HTML reading experience.</p></section>`;
}

async function sha256Text(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadRenderDocument(record, env) {
  let body;
  if (record.body_storage === "d1") {
    const result = await env.DB.prepare(`
      SELECT d.byte_count, d.chunk_count, c.chunk_index, c.payload_base64
      FROM judgment_body_documents d JOIN judgment_body_chunks c ON c.document_sha256 = d.sha256
      WHERE d.sha256 = ?1 AND d.kind = 'render' ORDER BY c.chunk_index
    `).bind(record.body_render_sha256).all();
    const rows = result.results || [];
    if (!rows.length || rows.length !== rows[0].chunk_count) throw new Error("Incomplete D1 judgment body");
    const bytes = new Uint8Array(rows[0].byte_count);
    let offset = 0;
    for (const [index, row] of rows.entries()) {
      if (row.chunk_index !== index || row.byte_count !== bytes.length || row.chunk_count !== rows.length) throw new Error("Invalid D1 body chunk sequence");
      const chunk = Uint8Array.from(atob(row.payload_base64), (character) => character.charCodeAt(0));
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== bytes.length) throw new Error("D1 body byte count mismatch");
    body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else {
  if (!record.body_render_r2_key || !record.body_render_sha256 || !env.JUDGMENT_BODIES) {
    throw new Error(`Validated body storage is unavailable for ${record.slug}`);
  }
  const object = await env.JUDGMENT_BODIES.get(record.body_render_r2_key);
  if (!object) throw new Error(`Validated render object is missing for ${record.slug}`);
  body = await object.text();
  }
  const hash = await sha256Text(body);
  if (hash !== record.body_render_sha256) {
    throw new Error(`Validated render hash mismatch for ${record.slug}`);
  }
  const document = JSON.parse(body);
  if (
    document.version !== "scr-body-v1"
    || document.neutralCitation !== record.neutral_citation
    || document.sourcePath !== record.source_path
    || !Array.isArray(document.blocks)
    || document.blocks.length === 0
  ) {
    throw new Error(`Validated render identity mismatch for ${record.slug}`);
  }
  return document;
}

async function judgmentSplitPilot(slug, env) {
  const result = await env.DB.prepare(`
    SELECT
      slug, public_id, decision_year, source_citation_year, title_source, scr_citation, neutral_citation,
      decision_date_iso, source_listing_url, source_path, content_status
    FROM judgments
    WHERE slug = ?1
    LIMIT 1
  `).bind(slug).all();
  const record = result.results?.[0];
  const document = record ? pilotDocumentsByCitation.get(record.neutral_citation) : null;

  if (!record || !document || record.source_path !== document.sourcePath) {
    return htmlResponse(pageShell({
      title: `Split View pilot unavailable | ${SITE_NAME}`,
      description: "This judgment is not part of the bounded Split View pilot.",
      canonical: `${SITE_ORIGIN}/judgments/${encodeURIComponent(slug)}`,
      robots: "noindex, nofollow",
      current: "judgments",
      content: `<main id="main" tabindex="-1" class="message-page"><h1>Split View pilot unavailable.</h1><p>This judgment has not yet passed the pilot capture checks.</p><a class="read-link" href="/judgments/${encodeURIComponent(slug)}">Return to the judgment record</a></main>`,
    }), 404, "noindex, nofollow");
  }

  const content = `
    <main id="main" tabindex="-1" class="detail-shell split-pilot-shell">
      <article>
        <header class="detail-header split-pilot-header">
          <p class="pilot-status">Pilot reading view · Not yet published</p>
          <h1>${escapeHtml(record.title_source)}</h1>
          <div class="detail-citations" role="group" aria-label="Citations">
            <span>${escapeHtml(record.scr_citation)}</span>
            <span>${escapeHtml(record.neutral_citation)}</span>
            <time datetime="${escapeHtml(record.decision_date_iso)}">${escapeHtml(formatDate(record.decision_date_iso))}</time>
          </div>
        </header>
        <section class="pilot-warning" aria-labelledby="pilot-warning-title">
          <h2 id="pilot-warning-title">Source-fidelity review is still in progress</h2>
          <p>This server-rendered preview uses ordered text blocks captured from the official SCR HTML view on ${escapeHtml(document.capturedAt)}. A supervised recapture on ${escapeHtml(document.revalidatedAt)} preserved the browser-serialized source DOM and matched these text blocks by SHA-256. Allowlisted emphasis, quotation levels, paragraph markers and footnote relationships are preserved without rendering source HTML. The original network-response bytes and complete assistive-technology review remain pending. This preview is not the official court document and must not be relied on as one.</p>
        </section>
        <div class="split-reading-layout">
          <nav class="split-contents" aria-label="Judgment sections">
            <h2>In this judgment</h2>
            <ol>
              <li><a href="#issue">Issue for consideration</a></li>
              <li><a href="#headnotes">Headnotes</a></li>
              <li><a href="#case-law">Case law cited</a></li>
              <li><a href="#acts">Acts</a></li>
              <li><a href="#keywords">Keywords</a></li>
              <li><a href="#origin">Case arising from</a></li>
              <li><a href="#appearances">Appearances</a></li>
              <li><a href="#judgment">Judgment</a></li>
              <li><a href="#result">Result</a></li>
            </ol>
            <dl class="pilot-provenance">
              <div><dt>Captured</dt><dd>${escapeHtml(document.capturedAt)}</dd></div>
              <div><dt>Revalidated</dt><dd>${escapeHtml(document.revalidatedAt)}</dd></div>
              <div><dt>Words</dt><dd>${document.wordCount.toLocaleString("en-IN")}</dd></div>
              <div><dt>Block hash</dt><dd><code>${escapeHtml(document.blockSha256.slice(0, 12))}…</code></dd></div>
            </dl>
          </nav>
          <section class="judgment-reading" aria-label="Captured judgment text">
            ${renderJudgmentBlocks(document.blocks)}
          </section>
        </div>
        <footer class="attribution split-attribution">
          <p><strong>Source:</strong> Supreme Court Reports (SCR). This independent pilot does not alter or replace the legal document. The authoritative source prevails.</p>
          <p><a class="source-link" href="${escapeHtml(record.source_listing_url)}" rel="external">Open the Supreme Court Reports source</a></p>
        </footer>
      </article>
    </main>`;

  return htmlResponse(pageShell({
    title: `Split View pilot: ${record.title_source} | ${SITE_NAME}`,
    description: `Non-indexed Split View pilot for ${record.title_source}, ${record.neutral_citation}.`,
    canonical: `${SITE_ORIGIN}${judgmentPath(record)}`,
    robots: "noindex, nofollow",
    current: "judgments",
    content,
  }), 200, "noindex, nofollow");
}

async function homePage(env, articleReview = false) {
  const releaseFilter = articleReview ? "" : "AND content_status = 'published'";
  const [latestResult, countResult] = await env.DB.batch([
    env.DB.prepare(`
      SELECT
        slug, public_id, decision_year, source_citation_year, title_source, scr_citation, neutral_citation,
        decision_date_iso, case_number_source, disposal_nature_source,
        result_excerpt_source
      FROM judgments
      WHERE source_system = 'scr' AND source_citation_year = 2026 ${releaseFilter}
      ORDER BY decision_date_iso DESC, id DESC
      LIMIT 5
    `),
    env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM judgments
      WHERE source_system = 'scr' AND source_citation_year = 2026 ${releaseFilter}
    `),
  ]);

  const latest = latestResult.results || [];
  const lead = latest[0] || null;
  const total = Number(countResult.results?.[0]?.total || 0);
  const latestItems = latest.map((record) => {
    const date = dateParts(record.decision_date_iso);
    return `
      <article class="latest-row">
        <time class="date-tile" datetime="${escapeHtml(record.decision_date_iso)}">
          <span class="visually-hidden">${escapeHtml(date.label)}</span>
          <span aria-hidden="true">${escapeHtml(date.month)}</span>
          <strong aria-hidden="true">${escapeHtml(date.day)}</strong>
        </time>
        <div>
          <h3><a href="${judgmentPath(record)}">${escapeHtml(displayCaseTitle(record.title_source))}</a></h3>
          <p>${escapeHtml(record.neutral_citation)} <span aria-hidden="true">·</span> ${escapeHtml(record.scr_citation)}</p>
        </div>
      </article>`;
  }).join("");

  const leadContent = lead ? `
    <article class="lead-record">
      <h1>${escapeHtml(lead.title_source)}</h1>
      <p class="lead-citations">
        <span>${escapeHtml(lead.neutral_citation)}</span>
        <span>${escapeHtml(lead.scr_citation)}</span>
        <time datetime="${escapeHtml(lead.decision_date_iso)}">${escapeHtml(formatDate(lead.decision_date_iso))}</time>
      </p>
      <section aria-labelledby="lead-source-title">
        <h2 id="lead-source-title">From the SCR record</h2>
        <p class="lead-excerpt">${escapeHtml(lead.result_excerpt_source || "No listing excerpt was supplied by Supreme Court Reports.")}</p>
      </section>
      <dl class="lead-facts">
        <div><dt>Case number</dt><dd>${escapeHtml(lead.case_number_source || "Not stated")}</dd></div>
        <div><dt>Result</dt><dd>${escapeHtml(lead.disposal_nature_source || "Not stated by the source")}</dd></div>
      </dl>
      <a class="read-link" href="${judgmentPath(lead)}">View judgment record</a>
    </article>` : `
    <section class="empty-state" aria-labelledby="empty-home-title">
      <h1 id="empty-home-title">The judgment library is being prepared.</h1>
      <p>No verified judgment records are available yet.</p>
    </section>`;

  const latestArticles = articleExpansion;
  const featuredArticle = latestArticles[0];
  const companionArticles = latestArticles.slice(1, 10);
  const homeImage=(a,featured=false)=>{
    if (a.id.startsWith('2026-insc-')) {
      return `<img src="${editorialArtworkPath(a.id)}" width="720" height="480" alt="" ${featured ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
    }
    const image=articleImages[a.id];return image?`<img src="${escapeHtml(featured?image.src:image.small)}" srcset="${image.variants.map(v=>`${escapeHtml(v.src)} ${v.width}w`).join(", ")}" sizes="${featured?'(min-width: 1424px) 886px, (min-width: 960px) calc((100vw - 76px) * .6667), calc(100vw - 20px)':'(max-width: 540px) 96px, 180px'}" width="1536" height="1024" alt="" ${featured?'fetchpriority="high"':'loading="lazy"'} decoding="async">`:'';};
  const articleDate = (article) => judgmentDateTime(article.date || article.metadata?.decision_date);
  const companionCard = (article) => {
    const path = escapeHtml(article.proposed_article_path);
    const title = escapeHtml(article.title);
    return `<article><a class="home-art-link" href="${path}" aria-label="${title}">${homeImage(article)}</a><div><h3><a href="${path}">${title}</a></h3>${articleDate(article)}<p>${escapeHtml(article.description)}</p></div></article>`;
  };
  const remainingArticles = latestArticles.length ? [...latestArticles.slice(10), ...publicArticles] : [];
  const editorialLead = featuredArticle ? `
    <section class="home-editorial" aria-labelledby="featured-label">
      <h2 id="featured-label" class="home-section-label">Featured article</h2>
      <article class="home-featured">
        <a class="home-art-link" href="${escapeHtml(featuredArticle.proposed_article_path)}" aria-label="${escapeHtml(featuredArticle.title)}">${homeImage(featuredArticle, true)}</a>
        <h1><a href="${escapeHtml(featuredArticle.proposed_article_path)}">${escapeHtml(featuredArticle.title)}</a></h1>
        ${articleDate(featuredArticle)}
        <p>${escapeHtml(featuredArticle.description)}</p>
      </article>
      <div class="home-section-heading">
        <h2 class="home-section-label">More articles</h2>
        ${latestArticles.length ? '<a href="/articles">View all articles</a>' : ''}
      </div>
      <div class="home-companions">${companionArticles.map(companionCard).join('')}</div>
      ${remainingArticles.length ? `
        <div class="home-companions" id="home-additional-articles">${remainingArticles.map(companionCard).join('')}</div>
        <div id="home-article-scroll-marker" aria-hidden="true"></div>
        <script type="module" src="/home-article-scroll.js"></script>` : ''}
    </section>` : '';
  const content = `
    <main id="main" tabindex="-1" class="home-shell home-publication">
      <div class="home-grid">
        ${editorialLead}
        <aside class="latest-panel" aria-labelledby="latest-title">
          <div class="section-heading">
            <h2 id="latest-title">Latest judgments</h2>
            <a href="${JUDGMENTS_ARCHIVE}">View all</a>
          </div>
          <div class="latest-list">
            ${latestItems || `<p class="empty-note">No judgments are available.</p>`}
          </div>
          ${articleReview?'':`<blockquote><p>A more open legal culture builds a more equal India.</p><cite>${SITE_NAME}</cite></blockquote>`}
        </aside>
      </div>
    </main>`;

  const robots = articleReview ? "noindex, nofollow" : total > 0 ? "index, follow" : "noindex, follow";
  return htmlResponse(pageShell({
    title: `${SITE_NAME} | Supreme Court judgments and legal journalism`,
    description: "Find and verify Supreme Court judgments, source records and accessible legal journalism from The Legal Chronicles.",
    canonical: `${SITE_ORIGIN}/`,
    robots,
    content,
  }), 200, robots);
}

function queryString(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== "" && value !== null && value !== undefined && value !== 1) {
      params.set(key, String(value));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

function archiveYearPath(year) {
  return `${JUDGMENTS_ARCHIVE}/supreme-court/${year}`;
}

function archiveDateFilter(year, month) {
  const yearClause = year ? `AND COALESCE(j.decision_year, j.source_citation_year) = ${Number(year)}` : '';
  const monthClause = month ? `AND substr(j.decision_date_iso, 1, 7) = '${year}-${month}'` : '';
  return `${yearClause} ${monthClause}`;
}

function archivePublicationFilter(localReview) {
  return localReview
    ? "AND (j.source_citation_year != 2025 OR j.content_status IN ('validated', 'published'))"
    : "AND j.content_status = 'published'";
}

async function judgmentArchive(request, env, year) {
  const localReview = isLocalArticleReview(request);
  const grouping = year ? 'substr(j.decision_date_iso, 6, 2)' : 'COALESCE(j.decision_year, j.source_citation_year)';
  const result = await env.DB.prepare(`
    SELECT ${grouping} AS period, COUNT(*) AS total
    FROM judgments AS j
    WHERE j.source_system = 'scr' ${archivePublicationFilter(localReview)}
      ${archiveDateFilter(year)}
    GROUP BY ${grouping}
    ORDER BY period DESC
  `).all();
  const periods = (result.results || []).filter(item => year ? /^(0[1-9]|1[0-2])$/.test(String(item.period)) : /^\d{4}$/.test(String(item.period)));
  const counts = new Map(periods.map(item => [String(item.period), Number(item.total)]));
  const total = Array.from(counts.values()).reduce((sum, count) => sum + count, 0);
  const title = year ? `${year} Supreme Court judgments` : 'Supreme Court judgments';
  const entries = year ? MONTH_NAMES.map((name, index) => ({ name, period: String(index + 1).padStart(2, '0') })) : periods.map(item => ({ name: String(item.period), period: String(item.period) }));
  const cards = entries.map(({ name, period }) => {
    const count = counts.get(period) || 0;
    const path = year ? `${archiveYearPath(year)}/${period}` : archiveYearPath(period);
    const label = `${count.toLocaleString('en-IN')} ${count === 1 ? 'judgment' : 'judgments'}`;
    return `<li>${count ? `<a class="archive-period-card" href="${path}"><span class="archive-period-name">${name}</span><span>${label}</span></a>` : `<div class="archive-period-card archive-period-empty"><span class="archive-period-name">${name}</span><span>${label}</span></div>`}</li>`;
  }).join('');
  const robots = localReview ? 'noindex, nofollow' : total ? 'index, follow' : 'noindex, follow';
  const path = year ? archiveYearPath(year) : JUDGMENTS_ARCHIVE;
  const content = `<main id="main" tabindex="-1" class="catalog-shell">
    <section class="catalog-intro"><h1>${title}</h1><p>${year ? 'Browse judgments by decision month.' : 'Browse judgments by decision year.'}</p><p class="source-note">Source: Supreme Court Reports (SCR). This collection does not claim complete annual coverage.</p></section>
    <form class="archive-search" action="${path}" method="get" role="search" aria-label="Search the judgment archive"><label for="archive-query">Search judgments${year ? ` in ${year}` : ''}</label><div><input id="archive-query" type="search" name="q" placeholder="Case name, citation or number"><button type="submit">Search</button></div></form>
    <section aria-labelledby="archive-periods"><div class="archive-heading"><h2 id="archive-periods">${year ? 'Months' : 'Years'}</h2><a href="${path}?view=all">View all judgments${year ? ` in ${year}` : ''}</a></div>
    ${cards ? `<ul class="archive-period-grid">${cards}</ul>` : '<p>No judgments available yet.</p>'}</section>
  </main>`;
  return htmlResponse(pageShell({ title: `${title} | ${SITE_NAME}`, description: `Browse Supreme Court Reports judgments by ${year ? 'month in ' + year : 'year'}.`, canonical: SITE_ORIGIN + path, robots, current: 'judgments', content }), 200, robots);
}

async function listJudgments(request, env, year, month, ctx) {
  const url = new URL(request.url);
  const catalogPath = year ? archiveYearPath(year) + (month ? '/' + month : '') : JUDGMENTS_ARCHIVE;
  const periodTitle = month ? `${MONTH_NAMES[Number(month) - 1]} ${year}` : year || '';
  const listingParams = month ? {} : { view: 'all' };
  const localReview = isLocalArticleReview(request);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 120);
  const caseType = (url.searchParams.get("case_type") || "").trim().slice(0, 100);
  const judge = (url.searchParams.get("judge") || "").trim().slice(0, 120);
  const page = integerParam(url.searchParams.get("page"), 1, 1, 500);
  const offset = (page - 1) * PAGE_SIZE;
  const likeQuery = `%${q}%`;

  const publicationFilter = archivePublicationFilter(localReview);
  const bindings = [];
  const bind = value => `?${bindings.push(value)}`;
  const conditions = [`j.source_system = 'scr' ${archiveDateFilter(year, month)} ${publicationFilter}`];
  if (q) {
    const param = bind(likeQuery);
    conditions.push(`(j.title_source LIKE ${param} OR j.neutral_citation LIKE ${param} OR j.scr_citation LIKE ${param} OR j.case_number_source LIKE ${param})`);
  }
  if (caseType) conditions.push(`j.case_type = ${bind(caseType)}`);
  if (judge) conditions.push(`EXISTS (
      SELECT 1
      FROM judgment_judges AS jj
      JOIN judges AS judge ON judge.id = jj.judge_id
      WHERE jj.judgment_id = j.id AND judge.slug = ${bind(judge)}
    )`);
  const where = conditions.join(' AND ');
  const cache = globalThis.caches?.default;
  const facetKey = archiveFacetKey(request, year, month);
  const cached = await readArchiveFacets(cache, facetKey);
  const queries = [
    env.DB.prepare(`
      SELECT
        j.slug, j.public_id, j.decision_year, j.source_citation_year, j.title_source, j.scr_citation, j.neutral_citation,
        j.decision_date_iso, j.case_number_source, j.case_type,
        j.disposal_nature_source, j.bench_size_source, j.bench_size, j.coram_source,
        j.result_excerpt_source, j.content_status
      FROM judgments AS j
      WHERE ${where}
      ORDER BY j.decision_date_iso DESC, j.id DESC
      LIMIT ?${bindings.length + 1} OFFSET ?${bindings.length + 2}
    `).bind(...bindings, PAGE_SIZE, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM judgments AS j WHERE ${where}`)
      .bind(...bindings),
  ];
  if (!cached) queries.push(
    env.DB.prepare(`
      SELECT case_type, COUNT(*) AS records
      FROM judgments AS j
      WHERE source_system = 'scr' ${archiveDateFilter(year, month)} ${publicationFilter} AND case_type IS NOT NULL
      GROUP BY case_type
      ORDER BY records DESC, case_type
    `),
    env.DB.prepare(`
      SELECT judge.slug, judge.name_source, COUNT(*) AS records
      FROM judges AS judge
      JOIN judgment_judges AS jj ON jj.judge_id = judge.id
      JOIN judgments AS j ON j.id = jj.judgment_id
      WHERE j.source_system = 'scr' ${archiveDateFilter(year, month)} ${publicationFilter}
      GROUP BY judge.id
      ORDER BY records DESC, judge.name_normalized
    `),
  );
  const [recordsResult, countResult, freshCaseTypes, freshJudges] = await env.DB.batch(queries);
  const caseTypesResult = cached?.caseTypes || freshCaseTypes;
  const judgesResult = cached?.judges || freshJudges;
  if (!cached && cache && facetKey) {
    const write = writeArchiveFacets(cache, facetKey, caseTypesResult, judgesResult);
    if (ctx?.waitUntil) ctx.waitUntil(write);
    else await write;
  }

  const records = recordsResult.results || [];
  const total = Number(countResult.results?.[0]?.total || 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  if (page > pages && total > 0) {
    return Response.redirect(
      `${url.origin}${catalogPath}${queryString({ ...listingParams, q, case_type: caseType, judge, page: pages })}`,
      302,
    );
  }
  const activeFilters = Boolean(q || caseType || judge);
  const canonical = `${SITE_ORIGIN}${catalogPath}${queryString({ ...listingParams, page: safePage })}`;
  const robots = localReview ? "noindex, nofollow" : activeFilters || total === 0 ? "noindex, follow" : "index, follow";

  const cards = records.map((record) => `
    <article class="judgment-card">
      <div class="citation-line">
        <span>${escapeHtml(record.neutral_citation)}</span>
        <span>${escapeHtml(record.scr_citation)}</span>
      </div>
      <h2><a href="${judgmentPath(record)}">${escapeHtml(record.title_source)}</a></h2>
      <dl class="card-facts">
        <div><dt>Decision</dt><dd><time datetime="${escapeHtml(record.decision_date_iso)}">${escapeHtml(formatDate(record.decision_date_iso))}</time></dd></div>
        <div><dt>Case</dt><dd>${escapeHtml(record.case_number_source)}</dd></div>
        <div><dt>Bench</dt><dd>${escapeHtml(record.bench_size ? `${record.bench_size} judges` : record.bench_size_source || "Not stated")}</dd></div>
      </dl>
      ${record.result_excerpt_source ? `<p class="excerpt">${escapeHtml(record.result_excerpt_source)}</p>` : ""}
      <a class="read-link" href="${judgmentPath(record)}">View judgment record</a>
    </article>
  `).join("");

  const caseTypeOptions = (caseTypesResult.results || []).map((item) => `
    <option value="${escapeHtml(item.case_type)}"${item.case_type === caseType ? " selected" : ""}>
      ${escapeHtml(item.case_type)} (${item.records})
    </option>
  `).join("");
  const judgeOptions = (judgesResult.results || []).map((item) => `
    <option value="${escapeHtml(item.slug)}"${item.slug === judge ? " selected" : ""}>
      ${escapeHtml(item.name_source)} (${item.records})
    </option>
  `).join("");

  const baseParams = { ...listingParams, q, case_type: caseType, judge };
  const previous = safePage > 1
    ? `<a rel="prev" href="${catalogPath}${queryString({ ...baseParams, page: safePage - 1 })}">Previous</a>`
    : `<span aria-disabled="true">Previous</span>`;
  const next = safePage < pages
    ? `<a rel="next" href="${catalogPath}${queryString({ ...baseParams, page: safePage + 1 })}">Next</a>`
    : `<span aria-disabled="true">Next</span>`;

  const content = `
    <main id="main" tabindex="-1" class="catalog-shell">
      <section class="catalog-intro" aria-labelledby="catalog-title">
        <h1 id="catalog-title">${periodTitle ? periodTitle + " " : ""}Supreme Court judgments</h1>
        <p>Browse the collected SCR catalog by case, judge, citation, and decision details.</p>
        <p class="source-note">This collection does not claim complete annual coverage. Source metadata: Supreme Court Reports (SCR). The authoritative source record prevails.</p>
      </section>
      <form class="filters" action="${catalogPath}" method="get" role="search">
        ${month ? "" : '<input type="hidden" name="view" value="all">'}
        <label class="search-field">
          <span>Search judgments</span>
          <input type="search" name="q" value="${escapeHtml(q)}" placeholder="Case name, citation or number" autocomplete="off">
        </label>
        <label>
          <span>Case type (SCR listing)</span>
          <select name="case_type">
            <option value="">All case types</option>
            ${caseTypeOptions}
          </select>
        </label>
        <label>
          <span>Judge</span>
          <select name="judge">
            <option value="">All judges</option>
            ${judgeOptions}
          </select>
        </label>
        <button type="submit">Apply filters</button>
        ${activeFilters ? `<a class="clear-link" href="${catalogPath}${queryString(listingParams)}">Clear</a>` : ""}
      </form>
      <section class="results" aria-labelledby="results-title">
        <div class="results-heading">
          <div>
            <h2 id="results-title">${total.toLocaleString("en-IN")} ${total === 1 ? "judgment" : "judgments"}</h2>
          </div>
          <p>Page ${safePage} of ${pages}</p>
        </div>
        <div class="judgment-list">
          ${cards || `<div class="empty-state"><h2>No judgments found</h2><p>Try removing a filter or searching with fewer words.</p></div>`}
        </div>
        ${total ? `<nav class="pagination" aria-label="Results pages">${previous}<span>${safePage} / ${pages}</span>${next}</nav>` : ""}
      </section>
    </main>
  `;

  return htmlResponse(pageShell({
    title: `${periodTitle ? periodTitle + " " : ""}Supreme Court Judgments${safePage > 1 ? ` — Page ${safePage}` : ""} | ${SITE_NAME}`,
    description: `Browse collected ${periodTitle ? periodTitle + " " : ""}Supreme Court Reports judgment metadata by case, judge, citation and decision details.${safePage > 1 ? ` Page ${safePage} of ${pages}.` : ""}`,
    canonical,
    robots,
    current: "judgments",
    content,
  }), 200, robots);
}

function metadataVerificationNotice(document, record) {
  const labels = {neutral_citation:'Neutral citation',decision_date:'Decision date',judge_spelling:'Judge name'};
  const corrections = Array.isArray(document?.metadataCorrections)
    ? document.metadataCorrections.filter(c => c && labels[c.field] && typeof c.original_value === 'string' && typeof c.corroborated_value === 'string') : [];
  if (!corrections.length) return '';
  const items = corrections.map(c => {
    let href = record.source_listing_url || 'https://scr.sci.gov.in/scrsearch/';
    try {
      const url = new URL(c.source_url);
      if (['https://api.sci.gov.in','https://scr.sci.gov.in'].includes(url.origin) && !url.username && !url.password) href=url.href;
    } catch { /* Fall back to the known official source action. */ }
    const retrieved = typeof c.retrieved_at === 'string' && !Number.isNaN(Date.parse(c.retrieved_at)) ? `<span> (retrieved <time datetime="${escapeHtml(c.retrieved_at)}">${escapeHtml(formatDate(c.retrieved_at.slice(0,10)))}</time>)</span>` : '';
    return `<li>${labels[c.field]}: ${escapeHtml(c.corroborated_value)}. The SCR listing or text reports ${escapeHtml(c.original_value)}. <a href="${escapeHtml(href)}" rel="external">Verification PDF</a>${retrieved}.</li>`;
  }).join('');
  return `<section aria-labelledby="metadata-verification-title"><h3 id="metadata-verification-title">Metadata verification</h3><ul>${items}</ul><p>The original SCR text is preserved without correction.</p></section>`;
}

async function judgmentDetail(slug, env, legacyRequest = null, articleReview = false) {
  const [recordResult, judgesResult, assetsResult] = await env.DB.batch([
    env.DB.prepare(`
      SELECT
        id, slug, public_id, title_source, scr_citation, neutral_citation,
        decision_date_source, decision_date_iso, decision_year,
        case_number_source, case_type, disposal_nature_source,
        bench_size_source, bench_size, coram_source, result_excerpt_source,
        source_listing_url, source_citation_year, source_path,
        content_status, source_checked_at, body_render_r2_key, body_storage,
        body_render_sha256, body_word_count, body_captured_at,
        body_validated_at, body_validation_version
      FROM judgments
      WHERE slug = ?1
      LIMIT 1
    `).bind(slug),
    env.DB.prepare(`
      SELECT judge.slug, judge.name_source, profile.display_name, jj.source_position, jj.is_author
      FROM judgment_judges AS jj
      JOIN judges AS judge ON judge.id = jj.judge_id
      LEFT JOIN judge_profiles AS profile ON profile.judge_id = judge.id
      JOIN judgments AS judgment ON judgment.id = jj.judgment_id
      WHERE judgment.slug = ?1
      ORDER BY jj.source_position
    `).bind(slug),
    env.DB.prepare(`
      SELECT asset_kind, action_status, verification_status
      FROM judgment_source_assets AS asset
      JOIN judgments AS judgment ON judgment.id = asset.judgment_id
      WHERE judgment.slug = ?1
      ORDER BY asset_kind
    `).bind(slug),
  ]);
  const record = recordResult.results?.[0];
  const localReview = articleReview || Boolean(legacyRequest && isLocalArticleReview(legacyRequest));
  if (record && record.content_status !== "published" && !localReview) {
    return new Response("Judgment not found", {status:404,headers:{"X-Robots-Tag":"noindex, nofollow"}});
  }
  if (legacyRequest && record?.public_id) return Response.redirect(new URL(judgmentPath(record),legacyRequest.url).href,308);
  if (!record) {
    return htmlResponse(pageShell({
      title: `Judgment not found | ${SITE_NAME}`,
      description: "The requested judgment record could not be found.",
      canonical: `${SITE_ORIGIN}/judgments/${encodeURIComponent(slug)}`,
      robots: "noindex, nofollow",
      content: `<main id="main" tabindex="-1" class="message-page"><h1>Judgment not found.</h1><p>The record may have moved or the address may be incorrect.</p><a class="read-link" href="${COURT_CATALOG}">Browse judgments</a></main>`,
    }), 404, "noindex, nofollow");
  }

  const companionArticle = articleExpansion.find(article =>
    article.judgmentId && article.judgmentId === record.public_id
    && article.judgmentPath === judgmentPath(record)
  );
  const judges = judgesResult.results || [];
  const assets = assetsResult.results || [];
  const isPublished = record.content_status === "published";
  const pilotDocument = pilotDocumentsByCitation.get(record.neutral_citation);
  let bodyDocument = null;
  let bodyMode = null;
  if (record.content_status === "validated" || record.content_status === "published") {
    try {
      bodyDocument = await loadRenderDocument(record, env);
      bodyMode = record.content_status;
    } catch (error) {
      console.error("Judgment body integrity error", error);
      const canonical = `${SITE_ORIGIN}${judgmentPath(record)}`;
      return htmlResponse(pageShell({
        title: `Judgment temporarily unavailable | ${SITE_NAME}`,
        description: "The verified judgment text is temporarily unavailable.",
        canonical,
        robots: "noindex, nofollow",
        current: "judgments",
        content: `<main id="main" tabindex="-1" class="message-page"><h1>The judgment text is temporarily unavailable.</h1><p>We detected a storage or integrity problem and have withheld the text rather than show an incomplete legal document.</p><a class="read-link" href="${COURT_CATALOG}">Browse judgments</a></main>`,
      }), 503, "noindex, nofollow");
    }
  } else if (pilotDocument && pilotDocument.sourcePath === record.source_path) {
    bodyDocument = pilotDocument;
    bodyMode = "pilot";
  }
  const robots = isPublished ? "index, follow" : "noindex, follow";
  const canonical = `${SITE_ORIGIN}${judgmentPath(record)}`;
  const assetLabels = {
    split_html: "Split view",
    html_view: "HTML view",
    source_pdf: "Source PDF",
    flip_view: "Flip view",
  };
  const sourceCoram = record.coram_source || bodyDocument?.blocks.find((block) => block.className === "Coram")?.text;
  const judgeLinks = judges.length
    ? judges.map((judge) => {
      const name = judge.display_name?.replace(/^Justice /u, "") || displayCaseTitle(judge.name_source);
      return `<a href="/judges/supreme-court/${encodeURIComponent(judge.slug)}">${escapeHtml(name)}</a>${judge.is_author ? " (author)" : ""}`;
    }).join(", ")
    : escapeHtml(sourceCoram?.replace(/^\[|\]$/gu, "") || "Not stated by the source");
  const assetItems = assets.map((asset) => `
    <li>
      <span>${escapeHtml(assetLabels[asset.asset_kind] || asset.asset_kind)}</span>
      <span>${asset.action_status === "listed" ? "Listed by SCR" : "Not listed"}</span>
    </li>
  `).join("");
  const bodyStatus = bodyMode === "pilot"
    ? `<section class="pilot-warning" aria-labelledby="body-status-title"><h2 id="body-status-title">Pilot text · Not yet published</h2><p>This source-attributed preview remains non-indexed while the complete 279-judgment corpus is collected and validated.</p></section>`
    : "";
  const bodyBlocks = bodyDocument?.blocks ?? [];
  const firstReadingBlock = bodyBlocks.findIndex(({ className }) =>
    !["Citation", "Party-Name", "Apeal", "Date-of-Decision", "Coram"].includes(className));
  const readingBlocks = record.source_citation_year === 2026 && firstReadingBlock > 0 ? bodyBlocks.slice(firstReadingBlock) : bodyBlocks;
  const hasPdf = record.public_id && await env.DB.prepare(`
    SELECT 1 FROM judgment_pdf_chunks c JOIN judgments j ON j.id = c.judgment_id
    WHERE j.public_id = ?1 AND c.chunk_index = 0
  `).bind(record.public_id).first();
  const content = `
    <main id="main" tabindex="-1" class="detail-shell reading-desk">
      <article class="judgment-detail">
        <header class="detail-header">
          <h1>${escapeHtml(displayCaseTitle(record.title_source))}</h1>
          ${hasPdf ? `<a class="reading-action" href="/judgments/pdf/${record.public_id}" download>Download PDF</a>` : bodyDocument ? '<a class="reading-action" href="#original-text">Read judgment</a>' : ''}
          <div class="detail-citations" role="group" aria-label="Citations"><span>${escapeHtml(record.scr_citation)}</span><span>${escapeHtml(record.neutral_citation)}</span><time datetime="${escapeHtml(record.decision_date_iso)}">${escapeHtml(formatDate(record.decision_date_iso))}</time></div>
          ${bodyStatus}
          ${companionArticle ? `<p class="article-review-link"><a href="${escapeHtml(companionArticle.proposed_article_path)}">Read the explainer</a></p>` : ''}
          ${articleReview && articleDrafts.some(a=>a.id===record.public_id) ? `<p class="article-review-link"><a href="${escapeHtml(articleDrafts.find(a=>a.id===record.public_id).proposed_article_path)}">Read the draft explainer for this judgment</a> · Editorial review pending</p>` : ""}
        </header>
        <div class="reading-desk-grid">
          <div class="desk-navigation">${bodyDocument ? judgmentContents(bodyDocument.blocks) : ''}${articleReview && record.public_id === "417b8667" ? '<a class="back-to-results" href="#kptcl-concurrence">Separate concurrence · official PDF guide</a>' : ''}</div>
          <section id="original-text" class="desk-document" aria-label="Original SCR text" tabindex="-1">
            ${bodyDocument ? `<section class="judgment-reading" aria-label="Judgment text">${renderJudgmentBlocks(readingBlocks, {paragraphPrefix: record.source_citation_year === 2025 ? "p" : "karol-p", extendedNumbering: Boolean(companionArticle)})}</section>` : `<section class="content-notice" aria-labelledby="text-status-title"><h2 id="text-status-title">Full judgment text is being verified.</h2><p>This page contains source metadata only. The original text is withheld until its source identity and fidelity are verified.</p></section>`}
            ${articleReview && record.public_id === "417b8667" ? kptclConcurrenceSupplement() : ""}
          </section>
          <aside class="record-panel" aria-labelledby="record-title">
            <h2 id="record-title">Case facts</h2>
            ${metadataVerificationNotice(bodyDocument,record)}
            ${record.source_citation_year === 2025 ? '<p class="source-note">Case number, case type and disposition are reported by the SCR search listing. Consult the original text when verifying the case record.</p>' : ''}
            <dl>
              <div><dt>Decision date</dt><dd><time datetime="${escapeHtml(record.decision_date_iso)}">${escapeHtml(formatDate(record.decision_date_iso))}</time></dd></div>
              <div><dt>Case number</dt><dd>${escapeHtml(record.case_number_source)}</dd></div>
              <div><dt>Case type</dt><dd>${escapeHtml(record.case_type || "Not stated")}</dd></div>
              <div><dt>Judges</dt><dd>${judgeLinks}</dd></div>
              ${record.source_citation_year === 2025 && bodyDocument ? `<div><dt>Authorship (SCR text)</dt><dd>${escapeHtml(judges.filter(judge => judge.is_author).map(judge => judge.name_source).join(", ") || "Not verified from the checked SCR author fields")}</dd></div>` : ''}
              <div><dt>Bench</dt><dd>${escapeHtml(record.bench_size ? `${record.bench_size} judges` : record.bench_size_source || "Not stated")}</dd></div>
              <div><dt>Disposition</dt><dd>${escapeHtml(record.disposal_nature_source || "Not stated by the source")}</dd></div>
            </dl>

            ${bodyDocument && record.bench_size && Number.parseInt(record.bench_size_source, 10) !== record.bench_size ? `<p class="source-note">The SCR search listing reports ${escapeHtml(record.bench_size_source || "no bench size")}. The bench above follows the preserved judgment text.</p>` : ""}
            ${record.source_citation_year === 2025 && bodyDocument ? '<p class="source-note">Bench order and authorship follow the preserved SCR judgment text. Where no author is identified in the checked source fields, authorship remains unverified. Search-listing markers may differ.</p>' : ''}
            ${record.body_captured_at ? `<p class="source-note">SCR text retrieved <time datetime="${escapeHtml(record.body_captured_at)}">${escapeHtml(formatDate(record.body_captured_at.slice(0,10)))}</time>.</p>` : ''}
          </aside>
        </div>
        <footer class="attribution"><p><strong>Source:</strong> Supreme Court Reports (SCR). This independent record does not alter the legal document. The authoritative source prevails.</p></footer>
      </article>
    </main>
  `;

  return htmlResponse(pageShell({
    title: `${record.title_source} | ${record.neutral_citation}`,
    description: bodyDocument
      ? `${record.title_source}. Complete judgment text for ${record.neutral_citation}; decided ${formatDate(record.decision_date_iso)}. Source: Supreme Court Reports.`
      : `${record.title_source}. ${record.neutral_citation}; decided ${formatDate(record.decision_date_iso)}. Source metadata from Supreme Court Reports.`,
    canonical,
    robots,
    current: "judgments",
    breadcrumbs: judgmentRecordBreadcrumbs(record, canonical),
    content,
  }), 200, robots);
}

function judgePortrait(name, directory=false) {
 const portrait=judgePortraits.find(p=>p.name===name);
 if(!portrait) return '';
 const small=portrait.variants[0],large=portrait.variants[1];
 return `<figure class="judge-portrait${directory?' judge-portrait-small':''}"><img src="${escapeHtml(large.path)}" srcset="${escapeHtml(small.path)} ${small.width}w, ${escapeHtml(large.path)} ${large.width}w" sizes="${directory?'72px':'(max-width: 44rem) 140px, (max-width: 60rem) 180px, 280px'}" width="${large.width}" height="${large.height}" alt="Portrait of ${escapeHtml(name)}" decoding="async" ${directory?'loading="lazy"':'loading="eager" fetchpriority="high"'}>${directory?'':`<figcaption><a href="${escapeHtml(portrait.source_url)}" rel="external">Photo: Supreme Court of India</a></figcaption>`}</figure>`;
}
async function judgesDirectory(env, localReview = false) {
 const status = localReview ? "record.content_status IN ('validated', 'published')" : "record.content_status='published'";
 const result = await env.DB.prepare(`SELECT j.slug,p.display_name,p.role_at_retrieval,COUNT(DISTINCT CASE WHEN ${status} THEN jj.judgment_id END) AS judgment_count FROM judge_profiles p JOIN judges j ON j.id=p.judge_id LEFT JOIN judgment_judges jj ON jj.judge_id=j.id LEFT JOIN judgments record ON record.id=jj.judgment_id GROUP BY j.id ORDER BY p.appointment_date,p.display_name`).all();
 return htmlResponse(pageShell({title:`Supreme Court judges | ${SITE_NAME}`,description:'Official-source biographies and judgments in our collection.',canonical:`${SITE_ORIGIN}/judges/supreme-court`,robots:'index, follow',content:`<main id="main" tabindex="-1" class="catalog-shell"><section class="catalog-intro"><h1>Supreme Court judges</h1><p>Read official-source biographies and explore judgments in our collection.</p><p class="source-note">Current judges and former judges connected to our 2026 catalog. This is not a complete historical directory. Roles reflect the official source when retrieved.</p></section><div class="judge-directory">${(result.results||[]).map(p=>`<article class="judge-directory-item">${judgePortrait(p.display_name,true)}<div><h2><a href="/judges/supreme-court/${encodeURIComponent(p.slug)}">${escapeHtml(p.display_name)}</a></h2><p>${escapeHtml(p.role_at_retrieval)} · ${Number(p.judgment_count)} ${localReview ? "judgments" : "published judgments"} in our collection</p></div></article>`).join('')}</div></main>`}),200,'index, follow');
}
async function judgeProfile(slug,request,env) {
 const status = isLocalArticleReview(request) ? "j.content_status IN ('validated', 'published')" : "j.content_status='published'";
 const result=await env.DB.prepare(`SELECT j.id,j.slug,j.name_source,p.* FROM judges j LEFT JOIN judge_profiles p ON p.judge_id=j.id WHERE j.slug=?1`).bind(slug).first();
 if(!result) return new Response('Judge not found',{status:404,headers:{'X-Robots-Tag':'noindex, nofollow'}});
 const counts=await env.DB.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(jj.is_author),0) AS authored FROM judgment_judges jj JOIN judgments j ON j.id=jj.judgment_id WHERE jj.judge_id=?1 AND ${status}`).bind(result.id).first();
 const judgments=await env.DB.prepare(`SELECT j.slug,j.public_id,j.decision_year,j.source_citation_year,j.title_source,j.neutral_citation,j.decision_date_iso,jj.is_author FROM judgments j JOIN judgment_judges jj ON jj.judgment_id=j.id WHERE jj.judge_id=?1 AND ${status} ORDER BY j.decision_date_iso DESC,j.id DESC LIMIT 20`).bind(result.id).all();
 let paragraphs=[];if(result.biography_json){paragraphs=JSON.parse(result.biography_json);if(await sha256Text(JSON.stringify(paragraphs))!==result.biography_sha256) throw Error('Judge biography integrity mismatch');}
 const name=result.display_name||result.name_source;
 const catalogHref=`${COURT_CATALOG}?judge=${encodeURIComponent(result.slug)}`;
 const dates=result.source_url?`<dl class="judge-career-dates">${[['Date of birth',result.birth_date],['Supreme Court appointment',result.appointment_date],['Retirement date listed',result.retirement_date]].map(([label,date])=>`<div><dt>${label}</dt><dd>${date?`<time datetime="${escapeHtml(date)}">${escapeHtml(formatDate(date))}</time>`:'Not recorded'}</dd></div>`).join('')}</dl>`:'';
 const sourceNote=result.source_url?`<p class="source-note judge-source"><a href="${escapeHtml(result.source_url)}" rel="external">Official biography source</a> · Retrieved <time datetime="${escapeHtml(result.retrieved_at)}">${escapeHtml(formatDate(result.retrieved_at.slice(0,10)))}</time>. Reproduced from the Supreme Court of India; roles reflect the source when retrieved.</p>`:'';
 const collectionStats=`<dl class="judge-collection-stats"><div><dt>Bench appearances</dt><dd>${Number(counts.total)}</dd></div><div><dt>Records identify this judge as author</dt><dd>${Number(counts.authored)}</dd></div></dl>`;
 const content=`<main id="main" tabindex="-1" class="detail-shell judge-profile">
 <header class="judge-identity${judgePortrait(name)?'':' judge-identity-no-photo'}">
 ${judgePortrait(name)}
 <div class="judge-identity-content"><p class="judge-court">Supreme Court of India</p><h1>${escapeHtml(name)}</h1><p class="judge-role">${escapeHtml(result.role_at_retrieval||'Biography not yet collected')}</p>${dates}
 <div class="judge-collection"><div><p class="judge-collection-label">In our collection</p>${collectionStats}</div><a class="judge-primary-link" href="#judge-judgments-title">View judgments</a></div></div>
 </header>
 <nav class="judge-section-nav" aria-label="On this profile"><a href="#biography-title">Biography</a><a href="#judge-judgments-title">Judgments</a></nav>
 <section class="judge-profile-section" aria-labelledby="biography-title"><div class="judge-section-label" aria-hidden="true">Biography</div><div class="judge-section-content"><h2 id="biography-title" tabindex="-1">Official biography</h2>${sourceNote}${paragraphs.length?paragraphs.map(p=>`<p class="judge-biography">${escapeHtml(p)}</p>`).join(''):'<p>An official biography has not yet been verified.</p>'}</div></section>
 <section class="judge-profile-section judge-judgments" aria-labelledby="judge-judgments-title"><div class="judge-section-label" aria-hidden="true">Judgments</div><div class="judge-section-content"><div class="judge-section-heading"><h2 id="judge-judgments-title" tabindex="-1">Judgments in our collection</h2>${Number(counts.total)>0?`<a class="read-link" href="${catalogHref}">Browse 2026 judgments</a>`:''}</div><nav aria-label="Judgments by year"><a href="${catalogHref}">2026 judgments</a> · <a href="/judgments/supreme-court/2025?judge=${encodeURIComponent(result.slug)}">2025 judgments</a></nav><p class="judge-collection-note">${Number(counts.total)} bench appearances · ${Number(counts.authored)} records identify this judge as author. These counts describe our collected records, not the judge’s complete career or individual agreement with every opinion.</p>${(judgments.results||[]).map(j=>`<article><h3><a href="${judgmentPath(j)}">${escapeHtml(displayCaseTitle(j.title_source))}</a></h3><p class="source-note">${escapeHtml(j.neutral_citation)} · ${escapeHtml(formatDate(j.decision_date_iso))} · ${j.is_author?'Author identified by SCR':'Bench member'}</p></article>`).join('')||'<p>No judgments connected to this judge are currently in our collection.</p>'}${counts.total>20?`<a class="read-link judge-all-link" href="${catalogHref}">Browse 2026 judgments in the catalog</a>`:''}</div></section></main>`;
 return htmlResponse(pageShell({title:`${name} | ${SITE_NAME}`,description:`Official-source biography of ${name} and published judgments in our collection.`,person:name,canonical:`${SITE_ORIGIN}/judges/supreme-court/${encodeURIComponent(slug)}`,robots:'index, follow',content}),200,'index, follow');
}

async function apiJudgments(request, env) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 120);
  const caseType = (url.searchParams.get("case_type") || "").trim().slice(0, 100);
  const judge = (url.searchParams.get("judge") || "").trim().slice(0, 120);
  const year = integerParam(url.searchParams.get("year"), 2026, 1900, 2100);
  const limit = integerParam(url.searchParams.get("limit"), 20, 1, 100);
  const page = integerParam(url.searchParams.get("page"), 1, 1, 10_000);
  const offset = (page - 1) * limit;
  const likeQuery = `%${q}%`;
  const where = `
    j.source_system = 'scr'
    AND j.source_citation_year = ?1
    AND j.content_status = 'published'
    AND (?2 = '' OR j.title_source LIKE ?3 OR j.neutral_citation LIKE ?3 OR j.scr_citation LIKE ?3 OR j.case_number_source LIKE ?3)
    AND (?4 = '' OR j.case_type = ?4)
    AND (?5 = '' OR EXISTS (
      SELECT 1 FROM judgment_judges AS jj
      JOIN judges AS judge ON judge.id = jj.judge_id
      WHERE jj.judgment_id = j.id AND judge.slug = ?5
    ))
  `;
  const bindings = [year, q, likeQuery, caseType, judge];
  const [recordsResult, countResult] = await env.DB.batch([
    env.DB.prepare(`
      SELECT
        j.slug, j.public_id, j.decision_year, j.source_citation_year, j.title_source, j.scr_citation, j.neutral_citation,
        j.decision_date_iso, j.case_number_source, j.case_type,
        j.disposal_nature_source, j.bench_size, j.bench_size_source,
        j.coram_source, j.result_excerpt_source, j.content_status,
        enrichment.lookup_status AS case_lookup_status,
        enrichment.verification_status AS case_verification_status
      FROM judgments AS j
      LEFT JOIN judgment_case_enrichments AS enrichment
        ON enrichment.judgment_id = j.id
      WHERE ${where}
      ORDER BY j.decision_date_iso DESC, j.id DESC
      LIMIT ?6 OFFSET ?7
    `).bind(...bindings, limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM judgments AS j WHERE ${where}`)
      .bind(...bindings),
  ]);
  const total = Number(countResult.results?.[0]?.total || 0);
  return jsonResponse({
    data: recordsResult.results || [],
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
    source: "Supreme Court Reports (SCR)",
  });
}

async function apiJudgment(slug, env) {
  const [
    recordResult,
    judgesResult,
    assetsResult,
    enrichmentResult,
    caseDocumentsResult,
    citationAliasesResult,
  ] = await env.DB.batch([
    env.DB.prepare(`
      SELECT
        slug, public_id, decision_year, source_citation_year, title_source, scr_citation, neutral_citation,
        decision_date_source, decision_date_iso, decision_year,
        case_number_source, case_type, disposal_nature_source,
        bench_size_source, bench_size, coram_source, result_excerpt_source,
        source_listing_url, source_citation_year, source_path,
        content_status, source_checked_at
      FROM judgments WHERE slug = ?1 LIMIT 1
    `).bind(slug),
    env.DB.prepare(`
      SELECT judge.slug, judge.name_source, jj.source_position, jj.is_author
      FROM judgment_judges AS jj
      JOIN judges AS judge ON judge.id = jj.judge_id
      JOIN judgments AS judgment ON judgment.id = jj.judgment_id
      WHERE judgment.slug = ?1 ORDER BY jj.source_position
    `).bind(slug),
    env.DB.prepare(`
      SELECT asset_kind, action_status, verification_status
      FROM judgment_source_assets AS asset
      JOIN judgments AS judgment ON judgment.id = asset.judgment_id
      WHERE judgment.slug = ?1 ORDER BY asset_kind
    `).bind(slug),
    env.DB.prepare(`
      SELECT
        enrichment.input_case_number,
        enrichment.lookup_status,
        enrichment.match_basis,
        enrichment.verification_status,
        enrichment.source_retrieved_at,
        court_case.source_case_identifier,
        court_case.source_url,
        court_case.matched_case_number_source,
        court_case.title_source AS case_title_source,
        court_case.petitioner_source,
        court_case.respondent_source,
        court_case.court_source,
        court_case.bench_source,
        court_case.case_type_source,
        court_case.case_number_source AS official_case_number_source,
        court_case.case_year,
        court_case.diary_number_source,
        court_case.filing_date_source,
        court_case.filing_date_iso,
        court_case.registration_date_source,
        court_case.registration_date_iso,
        court_case.decision_date_source AS official_decision_date_source,
        court_case.decision_date_iso AS official_decision_date_iso,
        court_case.disposal_date_source,
        court_case.disposal_date_iso,
        court_case.case_status_source,
        court_case.disposal_nature_source AS official_disposal_nature_source,
        court_case.category_source,
        court_case.official_neutral_citations_source,
        court_case.last_hearing_date_source,
        court_case.last_hearing_date_iso,
        court_case.next_hearing_date_source,
        court_case.next_hearing_date_iso
      FROM judgment_case_enrichments AS enrichment
      JOIN judgments AS judgment ON judgment.id = enrichment.judgment_id
      LEFT JOIN court_cases AS court_case ON court_case.id = enrichment.court_case_id
      WHERE judgment.slug = ?1
      LIMIT 1
    `).bind(slug),
    env.DB.prepare(`
      SELECT
        document.document_url_normalized AS url,
        document.label_source,
        document.document_type_source,
        document.document_date_source,
        document.document_date_iso,
        document.neutral_citation_source,
        CASE WHEN judgment_document.document_id IS NULL THEN 0 ELSE 1 END AS is_primary,
        judgment_document.match_basis
      FROM judgment_case_enrichments AS enrichment
      JOIN judgments AS judgment ON judgment.id = enrichment.judgment_id
      JOIN court_case_documents AS document ON document.court_case_id = enrichment.court_case_id
      LEFT JOIN judgment_case_documents AS judgment_document
        ON judgment_document.judgment_id = judgment.id
       AND judgment_document.document_id = document.id
      WHERE judgment.slug = ?1
      ORDER BY is_primary DESC, document.document_date_iso DESC, document.source_position
    `).bind(slug),
    env.DB.prepare(`
      SELECT
        alias.source_citation,
        alias.canonical_citation,
        alias.authority,
        alias.verification_source_url,
        alias.verified_at,
        alias.notes
      FROM judgment_citation_aliases AS alias
      JOIN judgments AS judgment ON judgment.id = alias.judgment_id
      WHERE judgment.slug = ?1
      ORDER BY alias.source_citation, alias.canonical_citation
    `).bind(slug),
  ]);
  const record = recordResult.results?.[0];
  if (!record || record.content_status !== "published") return jsonResponse({ error: "Judgment not found" }, 404);
  const enrichment = enrichmentResult.results?.[0] || null;
  const caseRecord = enrichment?.source_case_identifier ? {
    source_case_identifier: enrichment.source_case_identifier,
    source_url: enrichment.source_url,
    matched_case_number_source: enrichment.matched_case_number_source,
    title_source: enrichment.case_title_source,
    petitioner_source: enrichment.petitioner_source,
    respondent_source: enrichment.respondent_source,
    court_source: enrichment.court_source,
    bench_source: enrichment.bench_source,
    case_type_source: enrichment.case_type_source,
    case_number_source: enrichment.official_case_number_source,
    case_year: enrichment.case_year,
    diary_number_source: enrichment.diary_number_source,
    filing_date_source: enrichment.filing_date_source,
    filing_date_iso: enrichment.filing_date_iso,
    registration_date_source: enrichment.registration_date_source,
    registration_date_iso: enrichment.registration_date_iso,
    decision_date_source: enrichment.official_decision_date_source,
    decision_date_iso: enrichment.official_decision_date_iso,
    disposal_date_source: enrichment.disposal_date_source,
    disposal_date_iso: enrichment.disposal_date_iso,
    case_status_source: enrichment.case_status_source,
    disposal_nature_source: enrichment.official_disposal_nature_source,
    category_source: enrichment.category_source,
    official_neutral_citations_source: enrichment.official_neutral_citations_source,
    last_hearing_date_source: enrichment.last_hearing_date_source,
    last_hearing_date_iso: enrichment.last_hearing_date_iso,
    next_hearing_date_source: enrichment.next_hearing_date_source,
    next_hearing_date_iso: enrichment.next_hearing_date_iso,
  } : null;
  const caseEnrichment = enrichment ? {
    input_case_number: enrichment.input_case_number,
    lookup_status: enrichment.lookup_status,
    match_basis: enrichment.match_basis,
    verification_status: enrichment.verification_status,
    source_retrieved_at: enrichment.source_retrieved_at,
    source: "Supreme Court of India case status",
    case: caseRecord,
    official_documents: (caseDocumentsResult.results || []).map((document) => ({
      ...document,
      is_primary: Boolean(document.is_primary),
    })),
    citation_aliases: citationAliasesResult.results || [],
  } : null;
  return jsonResponse({
    data: {
      ...record,
      judges: judgesResult.results || [],
      ...(record.source_citation_year === 2025 ? {judge_attribution_source: "Preserved SCR judgment text", listing_metadata_note: "coram_source and bench_size_source preserve the search listing; judges and bench_size follow the reviewed original text.", authorship_status: (judgesResult.results || []).some(judge => judge.is_author) ? "identified_in_reviewed_source_fields" : "unverified"} : {}),
      source_assets: assetsResult.results || [],
      case_enrichment: caseEnrichment,
    },
    source: "Supreme Court Reports (SCR)",
    sources: [
      "Supreme Court Reports (SCR)",
      ...(caseEnrichment ? ["Supreme Court of India case status"] : []),
    ],
  });
}

async function apiFilters(env) {
  const [yearsResult, caseTypesResult, judgesResult, benchSizesResult] = await env.DB.batch([
    env.DB.prepare(`SELECT source_citation_year AS year, COUNT(*) AS records FROM judgments WHERE source_system = 'scr' AND content_status = 'published' GROUP BY source_citation_year ORDER BY year DESC`),
    env.DB.prepare(`SELECT case_type AS value, COUNT(*) AS records FROM judgments WHERE source_system = 'scr' AND content_status = 'published' AND case_type IS NOT NULL GROUP BY case_type ORDER BY records DESC, value`),
    env.DB.prepare(`
      SELECT judge.slug AS value, judge.name_source AS label, COUNT(*) AS records
      FROM judges AS judge
      JOIN judgment_judges AS jj ON jj.judge_id = judge.id
      JOIN judgments AS judgment ON judgment.id = jj.judgment_id
      WHERE judgment.source_system = 'scr' AND judgment.content_status = 'published'
      GROUP BY judge.id ORDER BY records DESC, judge.name_normalized
    `),
    env.DB.prepare(`SELECT bench_size AS value, CASE WHEN source_citation_year = 2025 THEN CAST(bench_size AS TEXT) || ' Judges' ELSE bench_size_source END AS label, COUNT(*) AS records FROM judgments WHERE source_system = 'scr' AND content_status = 'published' AND bench_size IS NOT NULL GROUP BY bench_size, label ORDER BY bench_size`),
  ]);
  return jsonResponse({
    data: {
      years: yearsResult.results || [],
      case_types: caseTypesResult.results || [],
      judges: judgesResult.results || [],
      bench_sizes: benchSizesResult.results || [],
    },
    source: "Supreme Court Reports (SCR)",
  });
}

async function sitemap(env, section = 'index') {
  const xmlResponse = content => textResponse(`<?xml version="1.0" encoding="UTF-8"?>\n${content}`, "application/xml; charset=utf-8", "public, max-age=300, s-maxage=3600");
  if (section === 'index' || section === 'pages') {
    const result = await env.DB.prepare(`SELECT DISTINCT source_citation_year FROM judgments WHERE source_system = 'scr' AND content_status = 'published' ORDER BY source_citation_year DESC`).all();
    const years = (result.results || []).map(record => record.source_citation_year).filter(year => [2025, 2026].includes(year));
    if (section === 'index') {
      const sections = ['pages', 'articles', 'judges', ...years.map(year => `judgments-${year}`)];
      return xmlResponse(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sections.map(name => `<sitemap><loc>${SITE_ORIGIN}/sitemaps/${name}.xml</loc></sitemap>`).join('')}</sitemapindex>`);
    }
    const periods = await env.DB.prepare(`SELECT DISTINCT COALESCE(decision_year, source_citation_year) AS year, substr(decision_date_iso, 6, 2) AS month FROM judgments WHERE source_system = 'scr' AND content_status = 'published' ORDER BY year DESC, month`).all();
    const archivePaths = new Set();
    if ((periods.results || []).length) archivePaths.add(JUDGMENTS_ARCHIVE);
    for (const { year, month } of periods.results || []) {
      if (!/^\d{4}$/.test(String(year))) continue;
      const path = archiveYearPath(year);
      archivePaths.add(path);
      if (/^(0[1-9]|1[0-2])$/.test(String(month))) archivePaths.add(path + '/' + month);
    }
    const paths = ['/', '/articles', '/judges/supreme-court', '/editorial-policy', '/corrections', `/authors/${authorProfile.slug}`, ...archivePaths];
    return xmlResponse(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<url><loc>${SITE_ORIGIN}${path}</loc></url>`).join('')}</urlset>`);
  }
  let urls;
  if (section === 'articles') {
    urls = [...publicArticles, ...articleExpansion].map(article => `<url><loc>${SITE_ORIGIN}${escapeHtml(article.proposed_article_path)}</loc><lastmod>${article.published_at || RELEASE_DATE}</lastmod></url>`).join('');
  } else if (section === 'judges') {
    const result = await env.DB.prepare(`SELECT j.slug FROM judges j JOIN judge_profiles p ON p.judge_id=j.id ORDER BY j.slug`).all();
    urls = (result.results || []).map(judge => `<url><loc>${SITE_ORIGIN}/judges/supreme-court/${escapeHtml(judge.slug)}</loc></url>`).join('');
  } else {
    const year = Number(section.slice('judgments-'.length));
    const result = await env.DB.prepare(`SELECT slug, public_id, decision_year, source_citation_year, updated_at FROM judgments WHERE source_system = 'scr' AND content_status = 'published' AND source_citation_year = ?1 ORDER BY id`).bind(year).all();
    urls = (result.results || []).map(record => `<url><loc>${SITE_ORIGIN}${judgmentPath(record)}</loc><lastmod>${escapeHtml(String(record.updated_at).slice(0,10))}</lastmod></url>`).join('');
  }
  return xmlResponse(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
}

function llmsTxt() {
  const articleLinks=[...articleExpansion, ...publicArticles].map(article=>`- [${article.title}](https://thelegalchronicles.com${article.proposed_article_path}): ${article.description}`).join("\n");
  return textResponse(`# The Legal Chronicles

> A judgment-first legal publication that preserves source material and clearly separates original records from editorial explanation.

## Canonical pages

- [Homepage](https://thelegalchronicles.com/): publication overview and latest records.
- [Supreme Court judgment catalog](https://thelegalchronicles.com${JUDGMENTS_ARCHIVE}): browse canonical records by case, citation, judge and decision details.
- [Articles](https://thelegalchronicles.com/articles): ${publicArticles.length + articleExpansion.length} AI-assisted explainers with source links and explicit review limits.
- [About the author](https://thelegalchronicles.com/authors/${authorProfile.slug}): author biography and published explainers.
- [Editorial policy](https://thelegalchronicles.com/editorial-policy): source checks, AI use, scope and correction standards.
- [Corrections](https://thelegalchronicles.com/corrections): report factual or source issues.
- [XML sitemap](https://thelegalchronicles.com/sitemap.xml): canonical URLs eligible for discovery.

## Source and attribution

- Judgment records identify Supreme Court Reports (SCR) as their source and link to the source record.
- The authoritative court or SCR material prevails over this independent publication.
- Editorial explanations are separate from the original legal record. They are AI-assisted and have not undergone independent human legal review.

## Published explainers

${articleLinks}

## Content status

- Unpublished or source-incomplete records are not enumerated here.
- No llms-full.txt is provided. Use each canonical HTML page and its linked official source so the legal text remains tied to its source and publication status.
`, "text/plain; charset=utf-8", "public, max-age=300, s-maxage=3600");
}

function errorPage(error, pathname = "/judgments") {
  console.error("Judgment catalog error", error);
  const isHome = pathname === "/";
  return htmlResponse(pageShell({
    title: `${isHome ? "Site" : "Catalog"} unavailable | ${SITE_NAME}`,
    description: `The ${isHome ? "website" : "judgment catalog"} is temporarily unavailable.`,
    canonical: `${SITE_ORIGIN}${isHome ? "/" : "/judgments"}`,
    robots: "noindex, nofollow",
    breadcrumbs: [breadcrumbItem("Home", "/"), breadcrumbItem(isHome ? "Site unavailable" : "Catalog unavailable", isHome ? "/" : "/judgments")],
    content: `<main id="main" tabindex="-1" class="message-page"><h1>The ${isHome ? "site" : "catalog"} is unavailable.</h1><p>Please try again shortly.</p><a class="read-link" href="${isHome ? "/" : "/judgments"}">Retry</a></main>`,
  }), 503, "noindex, nofollow");
}

function isLocalArticleReview(request) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname);
}
function articleArtwork(id, thumbnail = false, caseName = '', eager = false) {
  const image = articleImages[id];
  if (!image) return '';
  return `<figure class="${thumbnail ? 'article-artwork-thumbnail' : 'article-artwork'}"><img src="${escapeHtml(thumbnail ? image.small : image.src)}" srcset="${image.variants.map(v=>`${escapeHtml(v.src)} ${v.width}w`).join(", ")}" sizes="${thumbnail ? '160px' : '(min-width: 1424px) 1078px, (min-width: 960px) calc(100vw - 346px), calc(100vw - 48px)'}" width="${image.width}" height="${image.height}" alt="${thumbnail ? '' : escapeHtml(image.alt)}" loading="${eager ? 'eager' : 'lazy'}"${eager ? ' fetchpriority="high"' : ''} decoding="async">${thumbnail ? '' : `<figcaption><span class="article-artwork-case">${escapeHtml(caseName)}</span></figcaption>`}</figure>`;
}

function editorialArtworkPath(id) {
  return `/article-images/2026-supreme-court/${id}.webp`;
}

function editorialArtwork(article, thumbnail = false, caseName = '', eager = false) {
  return `<figure class="${thumbnail ? 'article-artwork-thumbnail' : 'article-artwork'}"><img src="${editorialArtworkPath(article.id)}" width="720" height="480" alt="${thumbnail ? '' : escapeHtml(article.alt)}" decoding="async"${thumbnail && !eager ? ' loading="lazy"' : ''}${eager ? ' fetchpriority="high"' : ''}>${thumbnail ? '' : `<figcaption><span class="article-artwork-case">${escapeHtml(caseName)}</span></figcaption>`}</figure>`;
}

function editorialProse(value, article) {
  const targets = article?.judgmentPath ? articleParagraphTargets[article.id] : null;
  const renderText = (prose) => {
    if (!targets) return escapeHtml(prose);
    let offset = 0;
    let linked = '';
    for (const token of articleCitationTokens(prose)) {
      if (!Object.hasOwn(targets, token.label)) continue;
      const target = `${article.judgmentPath}#${targets[token.label]}`;
      linked += escapeHtml(prose.slice(offset, token.start));
      linked += `<a class="article-paragraph-reference" href="${escapeHtml(target)}" aria-label="Judgment paragraph ${escapeHtml(token.label)}">${escapeHtml(token.text)}</a>`;
      offset = token.start + token.text.length;
    }
    return linked + escapeHtml(prose.slice(offset));
  };
  let html = '';
  let offset = 0;
  for (const match of value.matchAll(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g)) {
    html += renderText(value.slice(offset, match.index));
    const [, label, href, bold, emphasis] = match;
    if (href) {
      const link = new URL(href);
      const destination = link.origin === SITE_ORIGIN ? link.pathname + link.search + link.hash : link.href;
      html += `<a href="${escapeHtml(destination)}">${escapeHtml(label)}</a>`;
    } else {
      html += bold ? `<strong>${escapeHtml(bold)}</strong>` : `<em>${escapeHtml(emphasis)}</em>`;
    }
    offset = match.index + match[0].length;
  }
  return html + renderText(value.slice(offset));
}

function judgmentDateTime(date, label = true) {
  if (!date) return '';
  const formatted = escapeHtml(formatDate(date));
  return `<time datetime="${escapeHtml(date)}"${label ? ` aria-label="Judgment delivered ${formatted}"` : ''}>${formatted}</time>`;
}

function articleListCard({ path, title, date, citations, description, artwork, featured, heading = 'h2' }) {
  return `<li${featured?' class="article-list-featured"':''}><article><a class="article-list-image" href="${escapeHtml(path)}" aria-label="${escapeHtml(title)}">${artwork}</a><div class="article-list-copy">${featured?'<p class="article-list-label">Featured article</p>':''}<p class="article-list-meta">${judgmentDateTime(date)} · ${escapeHtml(citations)}</p><${heading}><a href="${escapeHtml(path)}">${escapeHtml(title)}</a></${heading}><p class="article-list-description">${escapeHtml(description)}</p></div></article></li>`;
}

function expansionArticleListing(articles) {
  if (!articles.length) return '';
  const cards = articles.map((article, i) => articleListCard({
    path: `/articles/${article.id}`,
    title: article.title,
    date: article.date,
    citations: article.citations || article.citation,
    description: article.description,
    artwork: editorialArtwork(article, true, '', i === 0),
    featured: i === 0,
    heading: 'h3',
  })).join('');
  return `<section aria-labelledby="editorial-batch"><h2 id="editorial-batch">Latest judgment explainers</h2><p class="article-index-scope">${articles.length} illustrated Supreme Court judgment explainers.</p><ol class="article-draft-list">${cards}</ol></section><h2>August 2026 collection</h2>`;
}

function articleReader({ title, caseName, summary, byline, body, sections, caseDetails, citations, judgmentPath, provenance, adjacentArticles }) {
  return [
    `<main id="main" tabindex="-1" class="article-reader"><article>`,
    `<header><h1>${escapeHtml(title)}</h1><div class="article-byline">${byline}</div><p class="article-summary">${summary}</p></header>`,
    `<div class="article-reading-layout"><div class="article-body">${body}</div>`,
    `<aside class="article-sidebar" aria-label="Article navigation and case details">`,
    `<nav class="article-contents" aria-label="In this article"><h2>In this article</h2><ol>${sections.map(([id,h])=>`<li><a href="#${id}">${escapeHtml(h)}</a></li>`).join('')}</ol></nav>`,
    `<section aria-labelledby="case-details"><h2 id="case-details" tabindex="-1">Case at a glance</h2><dl class="article-case-details">${caseDetails.map(([k,v])=>`<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl></section>`,
    `</aside></div>`,
    judgmentPath ? [
      `<div class="article-closing"><section class="article-next-step" aria-labelledby="read-judgment"><p class="article-eyebrow">The original decision</p><h2 id="read-judgment">Go deeper into the judgment</h2><p class="article-source-intro">Read the Court’s reasoning, operative directions and the captured SCR report in full.</p><p>${escapeHtml(caseName)}</p><p class="article-case-line">${escapeHtml(citations)}</p>`,
      `${provenance ? `<p class="article-source-provenance">${provenance}</p>` : ''}`,
      `<a class="article-source-action" href="${escapeHtml(judgmentPath)}">Read the full judgment</a></section></div>`,
    ].join('') : `<div class="article-closing"><section class="article-next-step" aria-labelledby="read-judgment"><h2 id="read-judgment">Source note</h2><p>The court records are cited by date and paragraph. Direct links are withheld to protect the privacy of people involved in this case.</p></section></div>`,
    `${adjacentArticles}</article></main>`,
  ].join('');
}

function articlePagination(previousArticle, nextArticle) {
  return `<nav class="article-pagination" aria-label="More articles">${previousArticle?`<a rel="prev" href="${escapeHtml(previousArticle.proposed_article_path)}"><span class="article-pagination-direction">Previous article</span><strong>${escapeHtml(previousArticle.title)}</strong></a>`:'<div></div>'}${nextArticle?`<a rel="next" href="${escapeHtml(nextArticle.proposed_article_path)}"><span class="article-pagination-direction">Next article</span><strong>${escapeHtml(nextArticle.title)}</strong></a>`:''}</nav>`;
}

function expansionArticleDetail(url, article, index) {
  const [caseLine, decisionLine, benchLine] = article.metadata;
  const [caseName, ...citations] = caseLine.replace(/^\*\*Case\*\* /, '').split(' · ');
  const [decision, ...caseNumbers] = decisionLine.replace(/^\*\*Decided\*\* /, '').split(' · ');
  const bench = benchLine.replace(/^\*\*[^*]+\*\* /, '');
  const sections = [['case-details', 'Case at a glance']];
  const body = [];
  let section;
  for (const block of article.body) {
    if (block.startsWith('## ')) {
      const id = `section-${sections.length}`;
      const heading = block.slice(3);
      sections.push([id, heading]);
      section = { id, heading, paragraphs: [] };
      body.push(section);
    } else if (section && !block.startsWith('*AI-assisted')) {
      section.paragraphs.push(block);
    } else {
      body.push(block);
    }
  }
  const position = index.findIndex(({ id }) => id === article.id);
  const neighbor = (offset) => {
    const draft = index[position + offset];
    return draft && { title: draft.title, proposed_article_path: `/articles/${draft.id}` };
  };
  const paragraph = (block) => `<p>${editorialProse(block, article)}</p>`;
  const content = articleReader({
    title: article.title, caseName, summary: editorialProse(article.lead, article),
    byline: `<p>Judgment delivered ${judgmentDateTime(article.date, false)}</p>`,
    body: editorialArtwork(article, false, caseName) + body.map((block) => typeof block === 'string'
      ? paragraph(block)
      : `<section aria-labelledby="${block.id}"><h2 id="${block.id}" tabindex="-1">${editorialProse(block.heading)}</h2>${block.paragraphs.map(paragraph).join('')}</section>`).join(''),
    sections,
    caseDetails: [['Case', caseName], ['Citations', citations.join(' · ')], ['Court', 'Supreme Court of India'], ['Judgment delivered', decision], ...(caseNumbers.length ? [['Case numbers', caseNumbers.join(' · ')]] : []), ['Bench as recorded', bench]],
    citations: citations.join(' · '), judgmentPath: article.judgmentPath,
    adjacentArticles: articlePagination(neighbor(-1), neighbor(1)),
  });
  const robots = isLocalArticleReview(new Request(url)) ? 'noindex, nofollow' : 'index, follow';
  const response = htmlResponse(pageShell({
    title: `${article.title} | ${SITE_NAME}`,
    description: article.lead,
    image: { src: editorialArtworkPath(article.id), alt: article.alt },
    canonical: SITE_ORIGIN + article.proposed_article_path,
    article: { ...article, citation: article.judgmentPath || article.citation },
    robots,
    content,
  }), 200, robots);
  if (robots === 'noindex, nofollow') response.headers.set('cache-control', 'no-store');
  return response;
}

function articleReviewPage(url) {
  const expansionArticle = articleExpansion.find(article => article.proposed_article_path === url.pathname);
  if (expansionArticle) return expansionArticleDetail(url, expansionArticle, articleExpansion);
  const index = url.pathname === '/articles' || url.pathname === '/articles/';
  const visibleArticles = isLocalArticleReview(new Request(url)) ? articleDrafts : publicArticles;
  const article = visibleArticles.find(a => a.proposed_article_path === url.pathname);
  if (!index && !article) return new Response('Article draft not found', {status:404,headers:{'X-Robots-Tag':'noindex, nofollow'}});
  let content;
  if (index) {
    const listingArticles=[visibleArticles.find(a=>a.id==='c936c42b'),...visibleArticles.filter(a=>a.id!=='c936c42b')].filter(Boolean);
    content = `<main id="main" tabindex="-1" class="article-index"><header class="article-index-header"><div><p class="article-eyebrow">Ideas and explanations</p><h1>Articles</h1><p>Understand the decisions shaping the law.</p></div><p class="article-index-collection">2026 collection<span>${listingArticles.length + articleExpansion.length} judgment explainers</span></p></header>${expansionArticleListing(articleExpansion)}<p class="article-index-collection">${listingArticles.length} judgment explainers</p><p class="article-index-scope">From judgments in our collection dated 3–12 August 2026. This selection does not cover every Supreme Court decision that month.</p><ol class="article-draft-list">${listingArticles.map((a,i)=>`<li${i===0?' class="article-list-featured"':''}><article><a class="article-list-image" href="${escapeHtml(a.proposed_article_path)}" aria-label="${escapeHtml(a.title)}">${articleArtwork(a.id,true,'',i===0).replace('sizes="160px"','sizes="(min-width: 960px) 640px, (min-width: 600px) 45vw, calc(100vw - 48px)"')}</a><div class="article-list-copy">${i===0?'<p class="article-list-label">Featured article</p>':''}<p class="article-list-meta">${judgmentDateTime(a.metadata.decision_date)} · ${escapeHtml(a.metadata.citations.join(' · '))}</p><h2><a href="${escapeHtml(a.proposed_article_path)}">${escapeHtml(a.title)}</a></h2><p class="article-list-description">${escapeHtml(a.description)}</p></div></article></li>`).join('')}</ol></main>`;
  } else {
    const a=article,m=a.metadata;
    const articlePosition=visibleArticles.findIndex(item=>item.id===a.id);
    const previousArticle=visibleArticles[articlePosition-1];
    const nextArticle=visibleArticles[articlePosition+1];
    const adjacentArticles=`<nav class="article-pagination" aria-label="More articles">${previousArticle?`<a rel="prev" href="${escapeHtml(previousArticle.proposed_article_path)}"><span class="article-pagination-direction">Previous article</span><strong>${escapeHtml(previousArticle.title)}</strong></a>`:'<div></div>'}${nextArticle?`<a rel="next" href="${escapeHtml(nextArticle.proposed_article_path)}"><span class="article-pagination-direction">Next article</span><strong>${escapeHtml(nextArticle.title)}</strong></a>`:''}</nav>`;
    const prose=text=>{
      let output=escapeHtml(text);
      if(a.officialSource?.url) output=output.replace(/\((N\. Kotiswar Singh, J\., concurring, paragraphs? [^()]+?; official judgment PDF, page (\d+)\.)\)/giu,(match,reference,page)=>`(<a class="article-paragraph-reference" href="${escapeHtml(a.officialSource.url)}#page=${page}" rel="external">${reference}</a>)`);
      if(a.id==='417b8667') output=output.replace(/\((Sanjay Karol, J\., paragraphs? (\d+)[^()]*?)\)/gu,(match,reference,paragraph)=>`(<a class="article-paragraph-reference" href="${escapeHtml(m.judgment_path)}#karol-p-${paragraph}">${reference}</a>)`);
      return output.replace(/\((?:Judgment, )?[Pp]aragraphs?[^)]*\)/g,ref=>`<a class="article-paragraph-reference" href="${escapeHtml(m.judgment_path)}#judgment">${ref}</a>`);
    };
    const sections=[['case-details','Case at a glance'],...a.sections.map(([h],i)=>[`section-${i+1}`,h]),...(a.officialFollowup?[['official-followup',a.officialFollowup.title]]:[]),...(a.officialSource?[['official-source',a.officialSource.title]]:[]),...(a.source_note?[['source-discrepancy',a.source_note.title]]:[]),['question','A question this judgment answers'],['appearances','Lawyers and appearances'],['origin','Procedural origin']];
  content=`<main id="main" tabindex="-1" class="article-reader"><article><header><h1>${escapeHtml(a.title)}</h1><div class="article-byline"><p>By <a class="article-author" href="/authors/yashodhan-deshmukh">${escapeHtml(a.human_author || "Yashodhan Deshmukh")}</a></p><p>Judgment delivered ${judgmentDateTime(m.decision_date, false)}</p>${a.updated_at?`<p>Updated <time datetime="${escapeHtml(a.updated_at)}">${escapeHtml(formatDate(a.updated_at))}</time></p>`:''}</div><p class="article-publication-disclosure">AI-assisted explanation. No independent human legal review has been performed. The identified main-case docket was checked on ${escapeHtml(formatDate(RELEASE_DATE))}; separate proceedings and implementation may not be reflected. The artwork is symbolic and AI-generated, not evidence or a photograph. This article is general information, not legal advice; consult the linked official source.</p><p class="article-summary">${prose(a.answer)}</p></header><div class="article-reading-layout"><div class="article-body">${articleArtwork(a.id,false,m.case_name,true)}${a.sections.map(([h,p],i)=>`<section aria-labelledby="section-${i+1}"><h2 id="section-${i+1}" tabindex="-1">${escapeHtml(h)}</h2><p>${prose(p)}</p></section>`).join('')}${a.officialFollowup?`<section aria-labelledby="official-followup"><h2 id="official-followup" tabindex="-1">${escapeHtml(a.officialFollowup.title)}</h2><p>${escapeHtml(a.officialFollowup.text)}</p><p><a href="${escapeHtml(a.officialFollowup.url)}" rel="external">${escapeHtml(a.officialFollowup.link_label)}</a></p></section>`:''}${a.officialSource?`<section aria-labelledby="official-source"><h2 id="official-source" tabindex="-1">${escapeHtml(a.officialSource.title)}</h2><p>${escapeHtml(a.officialSource.text)}</p><p><a href="${escapeHtml(a.officialSource.url)}" rel="external">${escapeHtml(a.officialSource.link_label)}</a></p><ul>${a.officialSource.paragraph_pages.map(item=>`<li><a href="${escapeHtml(a.officialSource.url)}#page=${item.page}" rel="external">${escapeHtml(item.label)}</a></li>`).join('')}</ul></section>`:''}${a.source_note?`<section aria-labelledby="source-discrepancy"><h2 id="source-discrepancy" tabindex="-1">${escapeHtml(a.source_note.title)}</h2><p>${escapeHtml(a.source_note.text)}</p><p><a href="${escapeHtml(a.source_note.url)}" rel="external">${escapeHtml(a.source_note.link_label)}</a></p></section>`:''}<section aria-labelledby="question"><h2 id="question" tabindex="-1">A question this judgment answers</h2><h3>${escapeHtml(a.question)}</h3><p>${prose(a.reply)}</p></section><section aria-labelledby="appearances"><h2 id="appearances" tabindex="-1">Lawyers and appearances recorded by SCR</h2><p>The following retains the source’s grouping and designations. It does not establish each lawyer’s role in every connected proceeding.</p><ul>${m.appearances.map(p=>`<li>${escapeHtml(p)}</li>`).join('')||'<li>No separate appearance list in this capture.</li>'}</ul></section><section aria-labelledby="origin"><h2 id="origin" tabindex="-1">Procedural origin recorded by SCR</h2>${m.origin.map(p=>`<p>${escapeHtml(p)}</p>`).join('')||'<p>Not separately recorded.</p>'}</section></div><aside class="article-sidebar" aria-label="Article navigation and case details"><nav class="article-contents" aria-label="In this article"><h2>In this article</h2><ol>${sections.map(([id,h])=>`<li><a href="#${id}">${escapeHtml(h)}</a></li>`).join('')}</ol></nav><section aria-labelledby="case-details"><h2 id="case-details" tabindex="-1">Case at a glance</h2><dl class="article-case-details">${[['Case',m.case_name],['Citations',m.citations.join(' · ')],['Court',m.court],['Judgment delivered',formatDate(m.decision_date)],['Case numbers',m.case_numbers.join('; ')],['Bench as recorded',m.bench.join('; ')],['Judgment author as recorded',m.judgment_author.join('; ')||'Not separately identified in the captured author field'],['Acts and rules listed by SCR',m.acts_listed_by_scr.join('; ')||'Not separately listed in this capture']].map(([k,v])=>`<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl></section></aside></div><div class="article-closing"><section class="article-next-step" aria-labelledby="read-judgment"><p class="article-eyebrow">The original decision</p><h2 id="read-judgment">Go deeper into the judgment</h2><p class="article-source-intro">Read the Court’s reasoning, operative directions and the captured SCR report in full.</p><p>${escapeHtml(m.case_name)}</p><p class="article-case-line">${escapeHtml(m.citations.join(" · "))}</p><p class="article-source-provenance"><a href="${escapeHtml(m.source_url)}" rel="external">Official SCR source</a> · Source retrieved <time datetime="${escapeHtml(m.source_retrieved_at)}">${escapeHtml(formatDate(m.source_retrieved_at.slice(0,10)))}</time></p><a class="article-source-action" href="${escapeHtml(m.judgment_path)}">Read the full judgment</a></section></div>${adjacentArticles}</article></main>`;
  }
  const isLocalReview=isLocalArticleReview(new Request(url));
  const articleForSchema=index?undefined:{...article,published_at:RELEASE_DATE};
  const robots=isLocalReview?'noindex, nofollow':'index, follow';
  const response=htmlResponse(pageShell({title:`${index?'Articles':article.title} | ${SITE_NAME}`,description:index?`Explore ${visibleArticles.length + articleExpansion.length} explainers for Supreme Court judgments in our collection.`:article.description,canonical:`${SITE_ORIGIN}${index?'/articles':article.proposed_article_path}`,robots,content,article:articleForSchema,image:index?undefined:articleImages[article.id],breadcrumbLabel:index?'Articles':article.title}),200,robots);
  if(isLocalReview) response.headers.set('cache-control','no-store');
  return response;
}

function publicationReviewPage(url) {
  const authorPath='/authors/'+authorProfile.slug;
  const isAuthor=url.pathname===authorPath;
  const isPolicy=url.pathname==='/editorial-policy';
  if(!isAuthor && !isPolicy && url.pathname!=='/corrections') return new Response('Not found',{status:404,headers:{'X-Robots-Tag':'noindex, nofollow'}});
  const title=isAuthor?authorProfile.name:isPolicy?'Editorial policy':'Corrections';
  const description=isAuthor?authorProfile.bio:isPolicy?'How The Legal Chronicles preserves court records, labels AI-assisted explanations, and handles source checks and correction requests.':'How to report a factual error, source discrepancy or accessibility issue to The Legal Chronicles.';
  const links=`<nav class="publication-links" aria-label="Publication information">${[[authorPath,'About the author'],['/editorial-policy','Editorial policy'],['/corrections','Corrections']].map(([path,label])=>`<a href="${path}"${url.pathname===path?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`;
  let body;
  if(isAuthor) {
    body=`<header class="publication-header"><p class="publication-eyebrow">Author</p><h1>${escapeHtml(authorProfile.name)}</h1><p class="publication-intro">${escapeHtml(authorProfile.bio)}</p></header><div class="publication-layout"><section aria-labelledby="author-articles"><h2 id="author-articles">Articles by ${escapeHtml(authorProfile.name)}</h2><p class="publication-note">These ${publicArticles.length} explainers are published with an explicit account of their AI-assisted preparation and review limits.</p><ol class="author-article-list">${publicArticles.map(a=>`<li><h3><a href="${escapeHtml(a.proposed_article_path)}">${escapeHtml(a.title)}</a></h3><p>${escapeHtml(a.description)}</p></li>`).join('')}</ol></section><aside aria-label="Author and publication"><h2>Author details</h2><dl><dt>Affiliation</dt><dd>Founder, ${escapeHtml(authorProfile.affiliation)}</dd><dt>Writing experience</dt><dd>Three years in the legal space</dd><dt>Bio updated</dt><dd><time datetime="${authorProfile.confirmedOn}">${escapeHtml(formatDate(authorProfile.confirmedOn))}</time></dd></dl>${links}</aside></div>`;
  } else if(isPolicy) {
    body=`<header class="publication-header"><p class="publication-eyebrow">Publication standards</p><h1>Editorial policy</h1><p class="publication-intro">The judgment is the source. Our role is to preserve the record and help readers understand it.</p><p class="publication-note">Updated <time datetime="${PUBLICATION_POLICY_UPDATED}">${escapeHtml(formatDate(PUBLICATION_POLICY_UPDATED))}</time>.</p></header><div class="publication-layout"><div>${editorialPolicySections.map(([id,h,paragraphs])=>`<section aria-labelledby="${id}"><h2 id="${id}" tabindex="-1">${escapeHtml(h)}</h2>${paragraphs.map(p=>`<p>${escapeHtml(p)}</p>`).join('')}${id==='pdf-sources'?'<p><a href="https://scr.sci.gov.in/scrsearch/">Supreme Court Reports</a> · <a href="https://registry.opendata.aws/indian-supreme-court-judgments/">Indian Supreme Court Judgments dataset</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></p>':''}${id==='dates'?'<p><a href="/corrections">How to request a correction</a></p>':''}</section>`).join('')}</div><aside><nav class="publication-contents" aria-label="In this policy"><h2>In this policy</h2><ol>${editorialPolicySections.map(([id,h])=>`<li><a href="#${id}">${escapeHtml(h)}</a></li>`).join('')}</ol></nav>${links}</aside></div>`;
  } else {
    const contact=correctionsEmail?`<a class="corrections-email" href="mailto:${escapeHtml(correctionsEmail)}">${escapeHtml(correctionsEmail)}</a>`:'<p class="publication-note">The corrections email is being confirmed before this page is published. No report form or message submission is active in this local preview.</p>';
    body=`<header class="publication-header"><p class="publication-eyebrow">Accuracy and accountability</p><h1>Request a correction</h1><p class="publication-intro">Help us keep the record accurate and the explanation clear.</p></header><div class="publication-layout"><div><section aria-labelledby="corrections-contact"><h2 id="corrections-contact">Corrections contact</h2>${contact}<p>Use this contact for factual errors, citation or attribution problems, source discrepancies and accessibility issues. Please do not send confidential case files or sensitive personal information.</p></section><section aria-labelledby="report-details"><h2 id="report-details">What to include</h2><ul><li>The page URL and the passage you believe needs correction.</li><li>A short explanation of the issue and the correction you suggest.</li><li>A judgment citation, paragraph reference or authoritative source link that supports your report, where available.</li></ul></section><section aria-labelledby="corrections-process"><h2 id="corrections-process">How corrections will be handled</h2><p>Reports should be checked against the underlying source. A verified substantive correction should identify what changed and when; an unresolved material error may require the article to be withheld or withdrawn. Minor formatting fixes should not change the meaning of the record.</p><p>Reports are handled as capacity allows; we do not promise a fixed response time. Published explainers have not undergone independent human legal review.</p><p><a href="/editorial-policy#dates">Read the corrections standard</a></p></section><section aria-labelledby="correction-history"><h2 id="correction-history">Correction history</h2><p><time datetime="2026-12-19">19 December 2026</time> · The catalog neutral citation for <a href="/judgments/supreme-court/2026/vayyaeti-srinivasarao-versus-gaineedi-jagajyothi-a7b7b81e">Vayyaeti Srinivasarao v. Gaineedi Jagajyothi</a> was corrected to 2026 INSC 59, as recorded in the official SCR report and preserved judgment text.</p></section></div><aside><h2>The source remains authoritative</h2><p>An editorial correction does not change a court judgment. A discrepancy in reproduced source material must be checked against the authoritative court source.</p>${links}</aside></div>`;
  }
  if(isAuthor) body=body.replace('These 20 judgment explainers',`These ${articleDrafts.length} judgment explainers`).replace('Three years in the legal space</dd>','Three years in the legal space, as of October 2026</dd>').replace('Bio updated</dt>','Bio confirmed</dt>');
  if(isPolicy) {
    const contents=`<nav class="publication-contents policy-jump-links" aria-label="In this policy"><h2>In this policy</h2><ol>${editorialPolicySections.map(([id,h])=>`<li><a href="#${id}">${escapeHtml(h)}</a></li>`).join('')}</ol></nav>`;
    body=body.replace('<div class="publication-layout">',contents+'<div class="publication-layout">').replace(/<nav class="publication-contents" aria-label="In this policy">.*?<\/nav>/,'<h2>Questions or corrections?</h2><p>For factual errors, attribution problems or source discrepancies, '+(correctionsEmail?`email <a href="mailto:${escapeHtml(correctionsEmail)}">${escapeHtml(correctionsEmail)}</a>.`:'visit our corrections page.')+'</p><p><a href="/corrections">What to include in your report</a></p>');
  }
  const content=`<main id="main" tabindex="-1" class="publication-page">${body}</main>`;
  const isLocalReview=isLocalArticleReview(new Request(url));
  const robots=isLocalReview?'noindex, nofollow':'index, follow';
  const response=htmlResponse(pageShell({title:`${title} | ${SITE_NAME}`,description,canonical:SITE_ORIGIN+url.pathname,robots,content,person:isAuthor?{name:authorProfile.name,description:authorProfile.bio}:undefined,breadcrumbs:[{name:'Home',url:SITE_ORIGIN+'/'},{name:title,url:SITE_ORIGIN+url.pathname}]}),200,robots);
  if(isLocalReview) response.headers.set('cache-control','no-store');return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      const readable = request.method === "GET" || request.method === "HEAD";
      let response;
      if (readable && ['thelegalchronicles.com','www.thelegalchronicles.com'].includes(url.hostname) && (url.protocol !== 'https:' || url.hostname !== 'thelegalchronicles.com')) {
        const destination = new URL(url); destination.protocol='https:'; destination.hostname='thelegalchronicles.com'; destination.port='';
        return Response.redirect(destination.href,308);
      }
      const cache = globalThis.caches?.default;
      const pageKey = archivePageKey(request);
      const cachedPage = await readArchivePage(cache, pageKey);
      if (cachedPage) {
        const hit = new Response(cachedPage.body, cachedPage);
        hit.headers.set('x-tlc-cache', 'hit');
        return request.method === "HEAD" ? bodyless(hit) : hit;
      }
      if (url.pathname.startsWith('/__tlc-internal-cache/')) {
        const missing = notFoundPage(url);
        missing.headers.set('cache-control', 'no-store');
        return request.method === 'HEAD' ? bodyless(missing) : missing;
      }
      if (readable && (url.pathname.startsWith('/authors/') || ['/editorial-policy','/corrections'].includes(url.pathname))) {
        response=publicationReviewPage(url);
      } else if (readable && (url.pathname === "/articles" || url.pathname.startsWith("/articles/"))) {
        response = articleReviewPage(url);
      } else if (readable && url.pathname === "/") {
        response = await homePage(env, isLocalArticleReview(request));
      } else if (readable && url.pathname === '/judges/supreme-court') {
        response = await judgesDirectory(env, isLocalArticleReview(request));
      } else if (readable && /^\/judges\/supreme-court\/[^/]+$/.test(url.pathname)) {
        response = await judgeProfile(decodeURIComponent(url.pathname.split('/').at(-1)),request,env);
      } else if (readable && /^\/judgments\/pdf\/[a-z0-9]{8}$/.test(url.pathname)) {
        response = await judgmentPdf(request, env, url.pathname.split("/").at(-1));
      } else if (readable && /^\/judgments\/supreme-court\/\d{4}(?:\/(?:0[1-9]|1[0-2]))?\/?$/.test(url.pathname)) {
        const [, , , year, month] = url.pathname.replace(/\/$/, '').split('/');
        const hasListQuery = ['view', 'q', 'case_type', 'judge', 'page'].some(key => url.searchParams.has(key));
        response = month || hasListQuery ? await listJudgments(request, env, year, month, ctx) : await judgmentArchive(request, env, year);
      } else if (readable && /^\/judgments\/supreme-court\/\d{4}\/[^/]+-[a-z0-9]{8}\/?$/.test(url.pathname)) {
        const parts = url.pathname.replace(/\/$/, '').split('/');
        response = await canonicalJudgment(request, env, parts[4].slice(-8), parts[3]);
      } else if (readable && (url.pathname === "/judgments" || url.pathname === "/judgments/")) {
        const hasListQuery = ['view', 'q', 'case_type', 'judge', 'page'].some(key => url.searchParams.has(key));
        response = hasListQuery ? await listJudgments(request, env, undefined, undefined, ctx) : await judgmentArchive(request, env);
      } else if (readable && /^\/judgments\/[^/]+\/split$/.test(url.pathname)) {
        const slug = decodeURIComponent(url.pathname.slice("/judgments/".length, -"/split".length));
        response = await judgmentDetail(slug, env, request);
      } else if (readable && /^\/judgments\/[^/]+$/.test(url.pathname)) {
        response = await judgmentDetail(decodeURIComponent(url.pathname.slice('/judgments/'.length)),env,request);
      } else if (readable && url.pathname === "/api/v1/judgments") {
        response = await apiJudgments(request, env);
      } else if (readable && /^\/api\/v1\/judgments\/[^/]+$/.test(url.pathname)) {
        response = await apiJudgment(decodeURIComponent(url.pathname.slice("/api/v1/judgments/".length)), env);
      } else if (readable && url.pathname === "/api/v1/filters") {
        response = await apiFilters(env);
      } else if (readable && url.pathname === "/api/v1/health") {
        response = jsonResponse({ ok: true, service: "judgment-catalog", version: 1 });
      } else if (readable && url.pathname === "/robots.txt") {
        response = textResponse(`User-agent: *\nDisallow: /api/\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`, "text/plain; charset=utf-8");
      } else if (readable && url.pathname === "/llms.txt") {
        response = llmsTxt();
      } else if (readable && url.pathname === "/sitemap.xml") {
        response = await sitemap(env);
      } else if (readable && /^\/sitemaps\/(pages|articles|judges|judgments-(2025|2026))\.xml$/.test(url.pathname)) {
        response = await sitemap(env, url.pathname.split('/').at(-1).slice(0,-4));
      } else {
        response = await env.ASSETS.fetch(request);
      }
      // Keep API and missing file responses separate from the HTML recovery page.
      if (readable && response.status === 404 && !url.pathname.startsWith('/api/')
          && (!/\.[a-z0-9]+$/i.test(url.pathname) || /\.html?$/i.test(url.pathname) || request.headers.get('accept')?.includes('text/html'))) {
        response = notFoundPage(url);
      }
      if (pageKey && response.status >= 400) {
        response = new Response(response.body, response);
        response.headers.set('cache-control', 'no-store');
      }
      if (pageKey && response.status === 200 && !/noindex/.test(response.headers.get('x-robots-tag') || '')) {
        response.headers.set('cache-control', 'public, max-age=60, s-maxage=60');
        response.headers.set('x-tlc-cache', 'miss');
      }
      if (request.method === 'GET' && cache && pageKey && response.status === 200) {
        const write = writeArchivePage(cache, pageKey, response.clone());
        if (ctx?.waitUntil) ctx.waitUntil(write);
        else await write;
      }
      return request.method === "HEAD" ? bodyless(response) : response;
    } catch (error) {
      if (error instanceof URIError && ["GET", "HEAD"].includes(request.method) && !url.pathname.startsWith("/api/")) {
        const response = notFoundPage(url);
        response.headers.set('cache-control', 'no-store');
        return request.method === "HEAD" ? bodyless(response) : response;
      }
      const response = url.pathname.startsWith("/api/")
        ? jsonResponse({ error: "Catalog temporarily unavailable" }, 503)
        : errorPage(error, url.pathname);
      response.headers.set('cache-control', 'no-store');
      console.error("Catalog request error", error);
      return request.method === "HEAD" ? bodyless(response) : response;
    }
  },
};
