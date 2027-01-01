// HD2Lab News | tests for the Apps Script publisher (tools/Code.gs)
// Run: node --test tools/
// Code.gs is Google Apps Script, so it is loaded into a vm context instead of being
// imported; the functions it declares there are the surface under test. Nothing in the
// file runs at load time (Apps Script would call none of it either), so no Apps Script
// globals need stubbing for the meta/title helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const context = vm.createContext({});
vm.runInContext(readFileSync(path.join(here, 'Code.gs'), 'utf8'), context, { filename: 'Code.gs' });
const gs = (name) => {
  const fn = context[name];
  assert.equal(typeof fn, 'function', name + ' is declared in Code.gs');
  return fn;
};

const SITE = 'https://hyangdan2.github.io/news/';
const SUFFIX = 'THE GLOBAL BRIEF — 오늘의 데일리 뉴스';

function metaContent(html, key) {
  const re = new RegExp('<meta\\b[^>]*\\b(?:property|name)\\s*=\\s*["\']' + key + '["\'][^>]*\\bcontent\\s*=\\s*["\']([^"\']*)["\']', 'i');
  const m = re.exec(html);
  return m ? m[1] : null;
}

function metaTagCount(html, key) {
  const re = new RegExp('<meta\\b[^>]*\\b(?:property|name)\\s*=\\s*["\']' + key + '["\']', 'gi');
  return (html.match(re) || []).length;
}

const BARE_PAGE = [
  '<!DOCTYPE html>',
  '<html lang="ko">',
  '<head>',
  '  <meta charset="UTF-8" />',
  '  <title>테스트</title>',
  '</head>',
  '<body><p>본문</p></body>',
  '</html>',
  ''
].join('\n');

// A page published before this change: full share block, old archive-wide title.
const STALE_PAGE = [
  '<!DOCTYPE html>',
  '<html lang="ko">',
  '<head>',
  '  <meta charset="UTF-8" />',
  '  <title>테스트</title>',
  '',
  '  <!-- SEO / Share (HD2Lab) -->',
  '  <meta name="description" content="설명" />',
  '  <meta property="og:type" content="website" />',
  '  <meta property="og:site_name" content="HD2Lab" />',
  '  <meta property="og:locale" content="ko_KR" />',
  '  <meta property="og:title" content="THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브" />',
  '  <meta property="og:description" content="OG 설명" />',
  '  <meta property="og:url" content="' + SITE + 'editions/2026-11-30-am.html" />',
  '  <meta property="og:image" content="' + SITE + 'assets/og-image.png?v=20261201" />',
  '  <meta name="twitter:card" content="summary_large_image" />',
  '  <meta name="twitter:title" content="THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브" />',
  '',
  '  <link rel="icon" type="image/svg+xml" href="/news/assets/favicon.svg?v=20261201" />',
  '</head>',
  '<body></body>',
  '</html>',
  ''
].join('\n');

test('edition share title opens with date, time and slot', () => {
  assert.equal(gs('newsShareTitle')('2026-12-01', 'am'), '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(gs('newsShareTitle')('2026-12-01', 'pm'), '[2026-12-01 18:30 석간] ' + SUFFIX);
});

test('edition paths name their own date and slot', () => {
  const editionTitle = gs('newsEditionTitle');
  assert.equal(editionTitle('editions/2026-12-01-am.html'), '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(editionTitle('editions/2026-12-01-pm.html'), '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.equal(editionTitle('editions/2025-01-09-am.html'), '[2025-01-09 06:05 조간] ' + SUFFIX);
  assert.equal(editionTitle('index.html'), 'THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브');
});

test('index title follows the newest edition the page carries', () => {
  const html = [
    'const EDITIONS = [',
    "  { id: '2026-12-01-pm', date: '2026-12-01', slot: 'pm' },",
    "  { id: '2026-12-01-am', date: '2026-12-01', slot: 'am' },",
    "  { id: '2026-11-30-pm', date: '2026-11-30', slot: 'pm' },",
    '];',
    "list.map(e => ({ id: e.id, date: e.date, slot: e.slot }));"
  ].join('\n');
  // A clock early in the morning of the next day must not override the page's own edition.
  const now = new Date('2026-12-02T00:10:00+09:00');
  assert.equal(gs('newsIndexTitle')(html, now), '[2026-12-01 18:30 석간] ' + SUFFIX);

  const amOnly = "const EDITIONS = [{ id: '2026-12-01-am', date: '2026-12-01', slot: 'am' }];";
  assert.equal(gs('newsIndexTitle')(amOnly, now), '[2026-12-01 06:05 조간] ' + SUFFIX);
});

test('index title also reads literal edition links', () => {
  const html = '<ul>' +
    '<li><a href="/news/editions/2026-12-01-am.html">조간</a></li>' +
    '<li><a href="/news/editions/2026-12-01-pm.html">석간</a></li>' +
    '<li><a href="/news/editions/2026-11-30-pm.html">어제</a></li>' +
    '</ul>';
  assert.equal(gs('newsIndexTitle')(html, new Date('2026-12-04T09:00:00+09:00')),
    '[2026-12-01 18:30 석간] ' + SUFFIX);
});

test('index title prefers an explicit edition marker', () => {
  const html = '<html><head></head><body data-edition="2026-12-02-am">' +
    "<script>const EDITIONS = [{ id: '2026-11-01-pm' }];</script></body></html>";
  assert.equal(gs('newsIndexTitle')(html, new Date('2026-12-05T20:00:00+09:00')),
    '[2026-12-02 06:05 조간] ' + SUFFIX);
  const named = '<body data-news-edition="2026-12-03-pm"></body>';
  assert.equal(gs('newsIndexTitle')(named, new Date('2026-12-05T20:00:00+09:00')),
    '[2026-12-03 18:30 석간] ' + SUFFIX);
});

test('index title falls back to updatedAt in KST', () => {
  const updated = "<script>const META = { updatedAt: '2026-12-01T18:36:00+09:00' };</script>";
  assert.equal(gs('newsIndexTitle')(updated, new Date('2026-12-09T00:00:00+09:00')),
    '[2026-12-01 18:30 석간] ' + SUFFIX);
  // UTC input is read as KST wall clock: 20:00Z is 05:00 KST the next day, still 조간.
  const utc = "<script>const META = { updatedAt: '2026-12-01T20:00:00Z' };</script>";
  assert.equal(gs('newsIndexTitle')(utc, new Date('2026-12-09T00:00:00+09:00')),
    '[2026-12-02 06:05 조간] ' + SUFFIX);
});

test('index title falls back to the KST clock and cuts over at noon', () => {
  const edition = gs('newsIndexEdition');
  const cases = [
    ['2026-12-01T11:59:00+09:00', 'am', '2026-12-01'],
    ['2026-12-01T12:00:00+09:00', 'pm', '2026-12-01'],
    ['2026-12-02T05:59:00+09:00', 'am', '2026-12-02'],
    ['2026-12-01T21:00:00Z', 'am', '2026-12-02'] // 06:00 KST the next day
  ];
  for (const [iso, slot, date] of cases) {
    const picked = edition('<html><head><title>x</title></head><body></body></html>', new Date(iso));
    assert.deepEqual({ date: picked.date, slot: picked.slot, source: picked.source },
      { date, slot, source: 'clock' }, iso);
  }
});

test('a page without the share block gets the full one with the current title', () => {
  const patched = gs('ensureNewsHeadMeta')(BARE_PAGE, true, SITE + 'editions/2026-12-01-am.html',
    '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(metaContent(patched, 'og:title'), '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(metaContent(patched, 'twitter:title'), '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(metaContent(patched, 'og:url'), SITE + 'editions/2026-12-01-am.html');
  assert.equal(metaContent(patched, 'og:image'), SITE + 'assets/og-image.png?v=20261201');
  assert.match(patched, /name="description" content="미국·유럽 증시 종목 심층분석/);
  assert.match(patched, /assets\/favicon\.svg/);
  assert.match(patched, /<\/title>\n\n  <!-- SEO \/ Share \(HD2Lab\) -->/);
});

test('a page that already carries OG meta is rewritten, not skipped', () => {
  const patched = gs('ensureNewsHeadMeta')(STALE_PAGE, true, SITE + 'editions/2026-12-01-pm.html',
    '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.notEqual(patched, STALE_PAGE);
  assert.equal(metaContent(patched, 'og:title'), '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.equal(metaContent(patched, 'twitter:title'), '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.equal(metaContent(patched, 'og:url'), SITE + 'editions/2026-12-01-pm.html');
  for (const key of ['og:title', 'twitter:title', 'og:url', 'og:image', 'og:description']) {
    assert.equal(metaTagCount(patched, key), 1, key + ' is not duplicated');
  }
  // Untouched parts of the block keep their place and value.
  assert.equal(metaContent(patched, 'og:description'), 'OG 설명');
  assert.match(patched, /  <meta property="og:title" content="\[2026-12-01 18:30 석간\]/);
});

test('a stale page with the same title is byte-identical after a second pass', () => {
  const first = gs('ensureNewsHeadMeta')(STALE_PAGE, true, SITE, '[2026-12-01 18:30 석간] ' + SUFFIX);
  const second = gs('ensureNewsHeadMeta')(first, true, SITE, '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.equal(second, first);
  const fresh = gs('ensureNewsHeadMeta')(BARE_PAGE, true, SITE, '[2026-12-01 18:30 석간] ' + SUFFIX);
  assert.equal(gs('ensureNewsHeadMeta')(fresh, true, SITE, '[2026-12-01 18:30 석간] ' + SUFFIX), fresh);
});

test('a share block missing twitter:title still gains one', () => {
  const html = STALE_PAGE.replace(/\n  <meta name="twitter:title"[^\n]*\n/, '\n');
  const patched = gs('ensureNewsHeadMeta')(html, true, SITE, '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(metaTagCount(patched, 'twitter:title'), 1);
  assert.equal(metaContent(patched, 'twitter:title'), '[2026-12-01 06:05 조간] ' + SUFFIX);
});

test('CRLF pages stay CRLF', () => {
  const crlf = BARE_PAGE.replace(/\n/g, '\r\n');
  const patched = gs('ensureNewsHeadMeta')(crlf, true, SITE, '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(patched.replace(/\r\n/g, '').includes('\n'), false);
  assert.equal(metaContent(patched, 'og:title'), '[2026-12-01 06:05 조간] ' + SUFFIX);
  assert.equal(gs('ensureNewsHeadMeta')(patched, true, SITE, '[2026-12-01 06:05 조간] ' + SUFFIX), patched);
});

test('non-HTML input is returned untouched', () => {
  const ensure = gs('ensureNewsHeadMeta');
  assert.equal(ensure(null, true, SITE, 'x'), null);
  assert.equal(ensure('plain text', true, SITE, 'x'), 'plain text');
  assert.equal(ensure(BARE_PAGE, false, SITE, 'x').includes('og:title'), false);
});

// ---- the files that are live on main ----

test('live editions carry their own date/time/slot title', () => {
  const dir = path.join(root, 'editions');
  const files = readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}-(am|pm)\.html$/.test(name));
  assert.ok(files.length > 0, 'editions/*.html exists');
  for (const name of files) {
    const html = readFileSync(path.join(dir, name), 'utf8');
    const expected = gs('newsEditionTitle')('editions/' + name);
    assert.equal(metaContent(html, 'og:title'), expected, name + ' og:title');
    assert.equal(metaContent(html, 'twitter:title'), expected, name + ' twitter:title');
    assert.equal(metaContent(html, 'og:url'), SITE + 'editions/' + name, name + ' og:url');
  }
});

test('live index.html carries the newest edition title', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const title = metaContent(html, 'og:title');
  assert.match(title, /^\[\d{4}-\d{2}-\d{2} (06:05 조간|18:30 석간)\] THE GLOBAL BRIEF — 오늘의 데일리 뉴스$/);
  assert.equal(title, gs('newsIndexTitle')(html, new Date()));
  assert.equal(metaContent(html, 'twitter:title'), title);
  assert.equal(metaContent(html, 'og:url'), SITE);
});

const LEGACY_CARTOONS = [
  '<!DOCTYPE html>', '<head><title>News</title></head>', '<body>',
  '  <figure><div id="hero-cartoon-tabs"></div><div id="hero-cartoon-frame"></div></figure>',
  '  <!-- duplicate cartoon gallery -->',
  '  <section id="section-cartoons-all">',
  '    <div id="cartoons-grid"></div>',
  '  </section>',
  '  <section id="section-six-news">KEEP</section>',
  '  <script>',
  "    const sections = ['section-hero', 'section-cartoons-all', 'section-six-news'];",
  '    function renderHero() { return ed.cartoons.map(c => c); }',
  '    function renderCartoonGallery() {',
  "      const grid = document.getElementById('cartoons-grid');",
  '      grid.innerHTML = ed.cartoons.map(c => c);',
  '    }',
  '    function renderAll() {',
  '      renderHero();',
  '      renderCartoonGallery();',
  '      renderSixNews();',
  '    }',
  '  </script>', '</body>', ''
].join('\n');

test('publisher keeps hero tabs and removes the duplicate gallery and renderer', () => {
  const patched = gs('prepareNewsHtml')(LEGACY_CARTOONS, SITE, 'Edition');
  assert.match(patched, /id="hero-cartoon-tabs"/);
  assert.match(patched, /id="hero-cartoon-frame"/);
  assert.match(patched, /id="section-six-news">KEEP/);
  assert.match(patched, /renderSixNews\(\);/);
  assert.doesNotMatch(patched, /section-cartoons-all|cartoons-grid|renderCartoonGallery|duplicate cartoon gallery/);
  assert.equal(metaContent(patched, 'og:title'), 'Edition');
  assert.equal(gs('prepareNewsHtml')(patched, SITE, 'Edition'), patched);
});

test('normalizer preserves unrelated, changed, and ambiguous templates', () => {
  const fn = gs('newsKeepSingleCartoonView');
  for (const html of [
    BARE_PAGE,
    LEGACY_CARTOONS.replace('id="hero-cartoon-tabs"', 'id="other-tabs"'),
    LEGACY_CARTOONS.replace('renderCartoonGallery();', 'renderCartoonGalleryNew();'),
    LEGACY_CARTOONS.replace('      renderCartoonGallery();', '      renderCartoonGallery();\n      renderCartoonGallery();')
  ]) assert.equal(fn(html), html);
});

test('legacy CRLF input stays CRLF', () => {
  const html = LEGACY_CARTOONS.replaceAll('\n', '\r\n');
  const patched = gs('newsKeepSingleCartoonView')(html);
  assert.notEqual(patched, html);
  assert.doesNotMatch(patched, /(?<!\r)\n/);
});

test('all served editions retain the single hero cartoon UI', () => {
  for (const file of ['index.html', ...readdirSync(path.join(root, 'editions')).map(name => 'editions/' + name)]) {
    const html = readFileSync(path.join(root, file), 'utf8');
    assert.equal((html.match(/id="hero-cartoon-tabs"/g) || []).length, 1, file);
    assert.match(html, /id="hero-cartoon-frame"/, file);
    assert.match(html, /id="cartoon-modal"/, file);
    assert.doesNotMatch(html, /section-cartoons-all|cartoons-grid|renderCartoonGallery/, file);
  }
});

// ---- One edition per file ----
const edition = (id, set) => `      {\n        id: '${id}',\n        slotLabel: '조간 \\'AM\\'',\n        dateLabel: '${id}',\n        tags: ['정치', 'AI'],\n        headline: 'H ${id}',\n        cartoons: ${set},\n        x: [\n          { a: 1 }\n        ]\n      }`;
const sourcePage = (ids) => '<script>\n' + ids.map((id) => `    const CARTOON_SET_${id.replace(/-/g, '_').toUpperCase()} = [\n      { img: "${id}" }\n    ];\n\n`).join('') +
  '    const EDITIONS = [\n' + ids.map((id) => edition(id, `CARTOON_SET_${id.replace(/-/g, '_').toUpperCase()}`)).join(',\n') + '\n    ];\n\n    const state = {};\n' +
  gs2('NEWS_LINKS_EDITS').map((e) => e[0]).join('\n') + '\n</script>';
function gs2(name) { return context[name]; }
const IDS = Array.from({ length: 20 }, (_, i) => `2026-12-${String(20 - (i >> 1)).padStart(2, '0')}-${i % 2 ? 'am' : 'pm'}`);
const idsOf = (html) => gs('newsEditionBlocks')(html).blocks.map((b) => b.id);

test('an edition page keeps its own edition and its own pictures only', () => {
  const out = gs('newsTrimEditions')(sourcePage(IDS), IDS[5]);
  assert.deepEqual([...idsOf(out)], [IDS[5]]);
  assert.equal(out.match(/const CARTOON_SET_/g).length, 1);
  assert.equal(gs('newsTrimEditions')(out, IDS[5]), out);
});

test('a picture set that another set borrows from stays', () => {
  const page = sourcePage(IDS).replace('      { img: "2026-12-20-pm" }', '      CARTOON_SET_2026_12_20_AM[0]');
  const out = gs('newsTrimEditions')(page, '2026-12-20-pm');
  assert.deepEqual(out.match(/const CARTOON_SET_\w+/g).map((x) => x.slice(-11)), ['12_20_PM', '12_20_AM'].map((x) => '26_' + x));
});

test('index.html keeps the newest week, also when the next page starts from the published one', () => {
  const out = gs('newsTrimEditions')(sourcePage(IDS), '');
  assert.deepEqual([...idsOf(out)], IDS.slice(0, 14));
  const next = out.replace('    const EDITIONS = [\n', `    const EDITIONS = [\n${edition('2026-12-21-am', '[]')},\n`);
  const again = gs('newsTrimEditions')(next, '');
  assert.deepEqual([...idsOf(again)], ['2026-12-21-am', ...IDS.slice(0, 13)]);
  assert.equal(again.match(/HD2Lab: editions in other files/g).length, 1);
  assert.equal(again.match(/const CARTOON_SET_/g).length, 13);
});

test('a page with another structure or without its own edition is left as it is', () => {
  const page = sourcePage(IDS), trim = gs('newsTrimEditions');
  for (const bad of [page.replace('    const EDITIONS = [\n', '    let EDITIONS = [\n'), page.replace("        id: '2026-12-15-am',", '        "id": "2026-12-15-am",'),
    page.replace('sel.innerHTML = EDITIONS.map(', 'sel.innerHTML = other('), page.replace('          { a: 1 }', '  broken'), '<p>x</p>']) assert.equal(trim(bad, IDS[0]), bad);
  assert.equal(trim(page, '2026-11-01-am'), page);
});

test('details for archive.json', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(gs('newsEditionDetails')(sourcePage(IDS))[IDS[0]])), { slotLabel: "조간 'AM'", dateLabel: IDS[0], headline: 'H ' + IDS[0], tags: ['정치', 'AI'] });
});

test('every edition in archive.json has a page that carries it', () => {
  const list = JSON.parse(readFileSync(path.join(root, 'archive.json'), 'utf8')).editions;
  assert.equal(list.length, readdirSync(path.join(root, 'editions')).length);
  for (const e of list) assert.ok(idsOf(readFileSync(path.join(root, e.path), 'utf8')).includes(`${e.date}-${e.slot}`), e.path);
});
