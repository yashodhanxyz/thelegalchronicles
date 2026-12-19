import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {articleDrafts} from '../src/data/article-drafts.generated.js';
import {articleImages} from '../src/data/article-images.generated.js';

const heldPaths = [
  '/articles/electrocution-compensation-what-kptcl-v-rekha-says-about-writ-petitions-and-strict-liability-417b8667',
  '/articles/motor-insurance-and-passenger-cover-the-thungala-dhana-laxmi-judgment-explained-52f43005',
  '/articles/goa-pwd-workers-win-regularisation-who-the-rupesh-gaonkar-order-covers-8c44c5bb',
];

test('only the 17 explicitly released explainers and their artwork are shipped',()=>{
 assert.equal(articleDrafts.length,17);
 assert.equal(Object.keys(articleImages).length,17);
 for(const article of articleDrafts){
  assert.equal(article.status,'published');
  assert.equal(article.publication_date,'2026-10-14');
  assert.equal(article.image_status,'published');
  assert.equal(Object.hasOwn(article,'legal_reviewer'),false);
 }
 for(const id of ['417b8667','52f43005','8c44c5bb']){
  assert.ok(!articleDrafts.some(a=>a.id===id));
  assert.ok(!Object.hasOwn(articleImages,id));
 }
});

test('published articles render as indexable server HTML with accurate disclosure and canonical judgment links',async()=>{
 for(const a of articleDrafts){
  const response=await worker.fetch(new Request(`https://thelegalchronicles.com${a.proposed_article_path}`),{});
  const html=await response.text();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('x-robots-tag'),'index, follow');
  assert.match(html,/rel="canonical" href="https:\/\/thelegalchronicles\.com\/articles\//);
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.ok(html.includes(`href="${a.metadata.judgment_path}"`));
  assert.ok(html.includes('AI-assisted explanation. No independent human legal review has been performed. The identified main-case docket was checked on 14 Oct 2026'));
  assert.ok(html.includes('This article is general information, not legal advice'));
  assert.ok(html.includes(`src="${articleImages[a.id].src}"`));
  assert.ok(html.includes(`Judgment delivered <time datetime="${a.metadata.decision_date}"`));
  assert.ok(!html.includes('Editorial note'));
  assert.ok(!html.includes('Human legal review is pending'));
  assert.ok(!html.includes('Draft prepared <time'));
  assert.ok(!/<script(?! type="application\/ld\+json")/.test(html));
  const graph=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const entity=graph['@graph'].find(node=>node['@type']==='Article');
  assert.equal(entity.datePublished,'2026-10-14');
  assert.equal(entity.dateModified,a.updated_at || '2026-10-14');
  assert.equal(entity.creativeWorkStatus,undefined);
  assert.equal(entity.citation,`https://thelegalchronicles.com${a.metadata.judgment_path}`);
 }
});

test('article index exposes exactly the released set and is crawlable',async()=>{
 const response=await worker.fetch(new Request('https://thelegalchronicles.com/articles'),{});
 const html=await response.text();
 assert.equal(response.status,200);
 assert.equal(response.headers.get('x-robots-tag'),'index, follow');
 assert.ok(html.includes('17 judgment explainers'));
 for(const article of articleDrafts)assert.ok(html.includes(article.proposed_article_path));
 for(const path of heldPaths)assert.ok(!html.includes(path));
});

test('source-incomplete and currentness-unresolved article paths fail closed',async()=>{
 for(const path of heldPaths){
  const response=await worker.fetch(new Request(`https://thelegalchronicles.com${path}`),{});
  assert.equal(response.status,404);
  assert.equal(response.headers.get('x-robots-tag'),'noindex, follow');
 }
});

test('the author-requested outcome and deadline corrections appear in the released articles',async()=>{
 const bharathamma=articleDrafts.find(a=>a.id==='3611705e');
 const html1=await (await worker.fetch(new Request(`https://thelegalchronicles.com${bharathamma.proposed_article_path}`),{})).text();
 assert.ok(html1.includes('The Court allowed the appeals and set aside the High Court’s impugned order.'));
 const sebi=articleDrafts.find(a=>a.id==='ab806c21');
 const html2=await (await worker.fetch(new Request(`https://thelegalchronicles.com${sebi.proposed_article_path}`),{})).text();
 assert.ok(html2.includes('Paragraph 20 allowed three months from receipt of the judgment to pay the reduced penalty if it had not already been paid.'));
});

test('local preview remains noindex and unpublished article paths are absent there too',async()=>{
 const a=articleDrafts[0];
 const response=await worker.fetch(new Request(`http://localhost:8792${a.proposed_article_path}`),{});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
 for(const path of heldPaths)assert.equal((await worker.fetch(new Request(`http://localhost:8792${path}`),{})).status,404);
});

test('the 85 expansion articles have public routes, unique OG artwork and privacy-aware source links', async () => {
 const {articleExpansion} = await import('../src/data/article-expansion.generated.js');
 const {readFile} = await import('node:fs/promises');
 const origin = 'https://thelegalchronicles.com';
 const images = new Set();
 const sensitive = new Set(['945', '958', '984', '1073', '1082', '1102', '1130', '1149', '1161', '1185', '1188', '1190', '1196', '1208']);
 const index = await (await worker.fetch(new Request(origin+'/articles'), {})).text();
 assert.equal(articleExpansion.length,85);
 for (const article of articleExpansion) {
  assert.ok(index.includes('href="'+article.proposed_article_path+'"'));
  const response = await worker.fetch(new Request(origin+article.proposed_article_path), {});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('x-robots-tag'),'index, follow');
  const html = await response.text();
  const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  assert.ok(html.includes(`Judgment delivered <time datetime="${article.date}"`), article.id);
  const graph=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const entity=graph['@graph'].find(node=>node['@type']==='Article');
  assert.equal(entity.datePublished,article.published_at,article.id);
  assert.equal(entity.dateModified,article.updated_at || article.published_at,article.id);
  const path = '/article-images/2026-supreme-court/'+article.id+'.webp';
  assert.equal(image,origin+path);
  assert.ok(html.includes('src="'+path+'"'));
  assert.equal((await readFile(new URL('../coming-soon'+path,import.meta.url))).toString('ascii',8,12),'WEBP');
  images.add(image);
  if (sensitive.has(article.id.split('-').at(-1))) {
   assert.equal(article.judgmentPath,null);
   assert.equal(article.judgmentId,null);
   assert.doesNotMatch(html,/article-source-action|api\.sci\.gov\.in|href="\/judgments\/supreme-court\/2026\//);
  }
 }
 assert.equal(images.size,85);
});

test('expansion citations link only verified paragraph labels and preserve privacy', async () => {
 const origin = 'https://thelegalchronicles.com';
 const {articleExpansion} = await import('../src/data/article-expansion.generated.js');
 const {articleParagraphTargets} = await import('../src/data/article-paragraph-targets.generated.js');
 const {articleCitationTokens} = await import('../src/article-citations.js');
 const {judgmentParagraphAnchors} = await import('../src/judgment-paragraphs.js');
 const blocks = [['L1','110.'],['L2','i.'],['L2','iii.'],['L2','110.4.'],['L1','111)']]
  .map(([c,marker])=>({className:'Judgement_'+c,paragraphMarker:marker,text:marker+' Example'}));
 assert.deepEqual([...judgmentParagraphAnchors(blocks,'karol-p',{extendedNumbering:true}).values()].map(a=>a.label),
  ['110','110(i)','110(iii)','110.4','111']);
 assert.deepEqual(articleCitationTokens('(13 October order, paras. 1–12.)'), []);
 assert.deepEqual(articleCitationTokens('(Para. 110(i)–(iii).)').map(t=>t.label), ['110(i)','110(iii)']);
 let count = 0;
 for (const article of articleExpansion) {
  const response = await worker.fetch(new Request(origin+article.proposed_article_path), {});
  const html = await response.text();
  const matches = [...html.matchAll(/class="article-paragraph-reference" href="([^"]+)"/g)].map(m=>m[1]);
  if (!article.judgmentPath) {
   assert.equal(matches.length, 0, article.id);
   continue;
  }
  const expected = [article.lead,...article.body].flatMap(articleCitationTokens).map(({label}) => {
   const anchor = articleParagraphTargets[article.id][label];
   assert.ok(anchor, article.id+' paragraph '+label);
   return article.judgmentPath+'#'+anchor;
  });
  assert.equal(matches.length,expected.length,article.id);
  assert.deepEqual(matches,expected,article.id);
  count += matches.length;
 }
 assert.equal(count,547);
});
