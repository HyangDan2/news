// HD2Lab News | Google Apps Script (V8)
// Script properties: GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO, DRIVE_FOLDER_ID.
// Set GITHUB_BRANCH optionally (default main). Run syncNewsToGitHub manually once,
// then installNewsTrigger once. Publish only public-ready content to the queue.
// Supported: YYYY-MM-DD-am.html / YYYY-MM-DD-pm.html, index.html, JPG/JPEG/PNG/WebP,
// and optional archive.json with {editions:[{path,title,...}]} or an array.
// Archive is rebuilt from actual edition paths; no source files are deleted.
// Head meta is enforced at publish time: index.html and every edition page get the HD2Lab
// favicon / OG / Twitter block. Only og:url differs - the archive root for index.html and
// the page's own URL for editions, so a shared edition unfurls with its own link. og:title
// and twitter:title always open with the page's date, time and slot:
//   editions/YYYY-MM-DD-am.html -> [YYYY-MM-DD 06:05 조간] THE GLOBAL BRIEF — 오늘의 데일리 뉴스
//   editions/YYYY-MM-DD-pm.html -> [YYYY-MM-DD 18:30 석간] THE GLOBAL BRIEF — 오늘의 데일리 뉴스
//   index.html -> the same shape, from the newest edition the page carries, else the KST clock
// (before noon 06:05 조간, from noon 18:30 석간). The injection is idempotent, and a page that
// already carries the share block is not left untouched: its og:title / twitter:title /
// og:url are rewritten to the current rule, so a republish never keeps a stale title.
function installNewsTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'syncNewsToGitHub')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncNewsToGitHub').timeBased().everyMinutes(10).create();
}

// ---- HD2Lab head meta (identical to the block added to index.html in 4ffb39d) ----
// Generated from index.html; keep in sync when the canonical block changes.
var NEWS_SITE_URL = 'https://hyangdan2.github.io/news/';
var NEWS_TITLE_SUFFIX = 'THE GLOBAL BRIEF — 오늘의 데일리 뉴스';
var NEWS_DEFAULT_TITLE = 'THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브';
var NEWS_SLOT_TIME = {am: '06:05', pm: '18:30'};
var NEWS_SLOT_LABEL = {am: '조간', pm: '석간'};
var NEWS_SLOT_CUTOFF_HOUR = 12;           // KST: before noon 조간, from noon 석간
var NEWS_KST_OFFSET_MINUTES = 9 * 60;
var NEWS_META_HEAD = [
  '  <!-- SEO / Share (HD2Lab) -->',
  '  <meta name="description" content="미국·유럽 증시 종목 심층분석, AI 신기술·쌀먹 루트, 1930s 시사만평을 조간 06:05·석간 18:30 두 판으로 정리해 일자·시간대별로 보관하는 데일리 뉴스 아카이브입니다." />'
];
var NEWS_FAVICON_LINKS = [
  '  <link rel="icon" type="image/svg+xml" href="/news/assets/favicon.svg?v=20261201" />',
  '  <link rel="icon" type="image/png" sizes="32x32" href="/news/assets/favicon-32x32.png?v=20261201" />',
  '  <link rel="apple-touch-icon" sizes="180x180" href="/news/assets/apple-touch-icon.png?v=20261201" />'
];
var NEWS_SHARE_META = [
  '  <meta property="og:type" content="website" />',
  '  <meta property="og:site_name" content="HD2Lab" />',
  '  <meta property="og:locale" content="ko_KR" />',
  '  <meta property="og:title" content="THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브" />',
  '  <meta property="og:description" content="미국·유럽 증시 종목 심층분석 · AI 신기술·쌀먹 루트 · 1930s 시사만평 통합판. 조간 06:05, 석간 18:30 KST — 두 판을 한 아카이브에 모았습니다." />',
  '  <meta property="og:url" content="https://hyangdan2.github.io/news/" />',
  '  <meta property="og:image" content="https://hyangdan2.github.io/news/assets/og-image.png?v=20261201" />',
  '  <meta property="og:image:secure_url" content="https://hyangdan2.github.io/news/assets/og-image.png?v=20261201" />',
  '  <meta property="og:image:type" content="image/png" />',
  '  <meta property="og:image:width" content="1200" />',
  '  <meta property="og:image:height" content="630" />',
  '  <meta property="og:image:alt" content="HD2Lab THE GLOBAL BRIEF — Two editions, one archive. 조간 06:05·석간 18:30 KST 데일리 뉴스 아카이브." />',
  '  <meta name="twitter:card" content="summary_large_image" />',
  '  <meta name="twitter:title" content="THE GLOBAL BRIEF — 조간·석간 통합 데일리 뉴스 아카이브" />',
  '  <meta name="twitter:description" content="미국·유럽 증시 종목 심층분석 · AI 신기술·쌀먹 루트 · 1930s 시사만평 통합판. 조간 06:05 · 석간 18:30 KST." />',
  '  <meta name="twitter:image" content="https://hyangdan2.github.io/news/assets/og-image.png?v=20261201" />'
];
// The lines a republish rewrites in place (they carry the page's date/time/slot and URL).
var NEWS_DYNAMIC_META_KEYS = ['og:title', 'twitter:title', 'og:url'];

function newsPad2(n) {
  return (n < 10 ? '0' : '') + n;
}

// Wall-clock parts in KST, whatever timezone the script project runs in.
function newsKstParts(when) {
  const ms = (when && typeof when.getTime === 'function' ? when.getTime() : Date.now()) +
    NEWS_KST_OFFSET_MINUTES * 60000;
  const d = new Date(ms);
  return {
    date: d.getUTCFullYear() + '-' + newsPad2(d.getUTCMonth() + 1) + '-' + newsPad2(d.getUTCDate()),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes()
  };
}

function newsSlotAtHour(hour) {
  return hour < NEWS_SLOT_CUTOFF_HOUR ? 'am' : 'pm';
}

// [YYYY-MM-DD HH:MM 조간/석간] THE GLOBAL BRIEF — 오늘의 데일리 뉴스
function newsShareTitle(date, slot) {
  const key = slot === 'am' ? 'am' : 'pm';
  return '[' + date + ' ' + NEWS_SLOT_TIME[key] + ' ' + NEWS_SLOT_LABEL[key] + '] ' + NEWS_TITLE_SUFFIX;
}

// Share title for a queue path: an edition names its own date and slot.
function newsEditionTitle(path) {
  const m = /(\d{4}-\d{2}-\d{2})-(am|pm)\.html$/i.exec(String(path || ''));
  return m ? newsShareTitle(m[1], m[2].toLowerCase()) : NEWS_DEFAULT_TITLE;
}

// The edition an archive index page is currently showing, in order of trust:
//   1. an explicit marker, data-edition="2026-12-01-pm" (also data-news-edition)
//   2. the newest edition the page names, either as EDITIONS data ({id: 'YYYY-MM-DD-am|pm'})
//      or as a literal editions/YYYY-MM-DD-am|pm.html link
//   3. the page's updatedAt timestamp, read in KST
//   4. the KST clock: 06:05 조간 before noon, 18:30 석간 from noon
function newsIndexEdition(html, now) {
  const src = typeof html === 'string' ? html : '';
  let m = /data-(?:news-)?edition\s*=\s*["'](\d{4}-\d{2}-\d{2})-(am|pm)["']/i.exec(src);
  if (m) return {date: m[1], slot: m[2].toLowerCase(), source: 'marker'};
  let best = null;
  [/id\s*:\s*["'](\d{4}-\d{2}-\d{2})-(am|pm)["']/gi,
   /editions\/(\d{4}-\d{2}-\d{2})-(am|pm)\.html/gi].forEach(re => {
    let hit;
    while ((hit = re.exec(src))) {
      const slot = hit[2].toLowerCase();
      const rank = hit[1] + (slot === 'pm' ? '1' : '0');
      if (!best || rank > best.rank) best = {rank: rank, date: hit[1], slot: slot};
    }
  });
  if (best) return {date: best.date, slot: best.slot, source: 'editions'};
  m = /updatedAt\s*:\s*["']([^"']+)["']/i.exec(src);
  if (m) {
    const t = new Date(m[1]);
    if (!isNaN(t.getTime())) {
      const kst = newsKstParts(t);
      return {date: kst.date, slot: newsSlotAtHour(kst.hour), source: 'updatedAt'};
    }
  }
  const kst = newsKstParts(now);
  return {date: kst.date, slot: newsSlotAtHour(kst.hour), source: 'clock'};
}

function newsIndexTitle(html, now) {
  const edition = newsIndexEdition(html, now);
  return newsShareTitle(edition.date, edition.slot);
}

function newsEscapeAttr(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Share block for one page. Same lines as the canonical index.html block, with og:url
// pointed at that page (archive root when no url is given) and the date/time/slot title
// in og:title and twitter:title.
function newsShareMeta(ogUrl, title) {
  const url = ogUrl || NEWS_SITE_URL;
  const text = newsEscapeAttr(title || NEWS_DEFAULT_TITLE);
  return NEWS_SHARE_META.map(line => {
    if (/property="og:title"/.test(line)) return '  <meta property="og:title" content="' + text + '" />';
    if (/property="og:url"/.test(line)) return '  <meta property="og:url" content="' + url + '" />';
    if (/name="twitter:title"/.test(line)) return '  <meta name="twitter:title" content="' + text + '" />';
    return line;
  });
}

function newsMetaTagPattern(key) {
  return new RegExp('<meta\\b[^>]*\\b(?:property|name)\\s*=\\s*["\']' + key + '["\'][^>]*>', 'i');
}

function newsMetaLine(block, key) {
  const re = new RegExp('(?:property|name)="' + key + '"');
  for (let i = 0; i < block.length; i++) if (re.test(block[i])) return block[i];
  return null;
}

// Point one existing meta tag at its current value. Returns null when the page has no
// such tag, so the caller can add it.
function newsSetMetaTag(html, key, line) {
  const m = newsMetaTagPattern(key).exec(html);
  if (!m) return null;
  return html.slice(0, m.index) + line.replace(/^[ \t]+/, '') + html.slice(m.index + m[0].length);
}

function newsInsertMetaLine(html, line, afterKey) {
  const nl = /\r\n/.test(html) ? '\r\n' : '\n';
  const anchor = newsMetaTagPattern(afterKey || 'og:image').exec(html);
  if (anchor) {
    const at = anchor.index + anchor[0].length;
    return html.slice(0, at) + nl + line + html.slice(at);
  }
  return insertNewsHeadLines(html, [line]);
}

// Insert the given head lines after <title>…</title> (or before </head> as a fallback).
// Blank lines around the inserted block are normalized so re-insertion is byte-stable,
// and the file's own line ending (LF or CRLF) is kept.
function insertNewsHeadLines(html, lines) {
  const nl = /\r\n/.test(html) ? '\r\n' : '\n';
  const body = lines.join(nl);
  const title = /<\/title\s*>/i.exec(html);
  if (title) {
    const at = title.index + title[0].length;
    const rest = html.slice(at).replace(/^(?:\r?\n)(?:[ \t]*\r?\n)*/, nl);
    return html.slice(0, at) + nl + nl + body + nl + rest;
  }
  const head = /<\/head\s*>/i.exec(html);
  if (!head) return html;
  const rest = html.slice(head.index).replace(/^(?:\r?\n)+/, '');
  return html.slice(0, head.index).replace(/[ \t\r\n]*$/, '') + nl + body + nl + rest;
}

// Idempotent favicon / share meta injection and share-title refresh.
// share=true: full block (description + icons + OG + Twitter), og:url = ogUrl when given
// (an edition's own address) and the archive root otherwise, the title's date/time/slot
// prefix from `title`. A page that already carries the share block keeps its place; only
// og:title / twitter:title / og:url are rewritten, so re-uploading a page with older meta
// updates it instead of leaving the stale title behind.
// share=false: favicon links only.
function ensureNewsHeadMeta(html, share, ogUrl, title) {
  if (typeof html !== 'string' || html.indexOf('<head') < 0) return html;
  const hasFavicon = /assets\/favicon\.svg/i.test(html);
  const hasShare = /property\s*=\s*["']og:image["']/i.test(html);
  if (!share) return hasFavicon ? html : insertNewsHeadLines(html, NEWS_FAVICON_LINKS);
  const block = newsShareMeta(ogUrl, title);
  if (!hasShare) {
    let lines = NEWS_META_HEAD.slice();
    if (!hasFavicon) lines = lines.concat(NEWS_FAVICON_LINKS);
    return insertNewsHeadLines(html, lines.concat(block));
  }
  let out = html;
  let afterKey = 'og:image';
  NEWS_DYNAMIC_META_KEYS.forEach(key => {
    const line = newsMetaLine(block, key);
    const updated = newsSetMetaTag(out, key, line);
    if (updated !== null) {
      out = updated;
    } else {
      out = newsInsertMetaLine(out, line, afterKey);
      afterKey = key;
    }
  });
  return out;
}

// The current News template renders the same ed.cartoons in its hero tabs and
// in a second gallery. Keep the hero, its modal, and its source links. Only
// normalize recognized legacy pages; don't remove an independent gallery from
// a different template, or remove markup without removing its render call.
function newsKeepSingleCartoonView(html) {
  if (typeof html !== 'string' ||
      !/id=["']hero-cartoon-tabs["']/.test(html) ||
      !/id=["']hero-cartoon-frame["']/.test(html)) return html;

  const gallery = /^[ \t]*(?:<!--[^\r\n]*-->[ \t]*\r?\n[ \t]*)?<section\b[^>]*\bid=["']section-cartoons-all["'][^>]*>[\s\S]*?<\/section>[ \t]*\r?\n/gm;
  const renderer = /^([ \t]*)function renderCartoonGallery\(\)[ \t]*\{[\s\S]*?^\1\}[ \t]*\r?\n/gm;
  const call = /^[ \t]*renderCartoonGallery\(\);[ \t]*\r?\n/gm;
  const sectionsEntry = /(['"])section-cartoons-all\1[ \t]*,[ \t]*/g;
  const sections = html.match(gallery) || [];
  const renderers = html.match(renderer) || [];
  const calls = html.match(call) || [];
  if (sections.length !== 1 || renderers.length !== 1 || calls.length !== 1 ||
      !/id=["']cartoons-grid["']/.test(sections[0]) ||
      !/getElementById\(['"]cartoons-grid['"]\)/.test(renderers[0]) ||
      !/ed\.cartoons\.map\(/.test(html)) return html;

  return html.replace(gallery, '').replace(renderer, '').replace(call, '').replace(sectionsEntry, '');
}

function prepareNewsHtml(html, ogUrl, title) {
  return ensureNewsHeadMeta(newsKeepSingleCartoonView(html), true, ogUrl, title);
}

function syncNewsToGitHub() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const p = PropertiesService.getScriptProperties();
    const cfg = {};
    ['GITHUB_TOKEN','GITHUB_OWNER','GITHUB_REPO','DRIVE_FOLDER_ID'].forEach(k => {
      cfg[k] = p.getProperty(k);
      if (!cfg[k]) throw new Error('Missing property: ' + k);
    });
    const branch = p.getProperty('GITHUB_BRANCH') || 'main';
    const base = 'https://api.github.com/repos/' + encodeURIComponent(cfg.GITHUB_OWNER) + '/' + encodeURIComponent(cfg.GITHUB_REPO);
    function api(method, path, data) {
      const options = {method:method, headers:{Authorization:'Bearer '+cfg.GITHUB_TOKEN,
        Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}, muteHttpExceptions:true};
      if (data !== undefined) {options.contentType='application/json';options.payload=JSON.stringify(data);}
      const r = UrlFetchApp.fetch(base+path,options), code=r.getResponseCode();
      if (code < 200 || code >= 300) throw new Error('GitHub '+method+' '+path+' HTTP '+code);
      return JSON.parse(r.getContentText());
    }
    const folder = DriveApp.getFolderById(cfg.DRIVE_FOLDER_ID);
    const iter = folder.getFiles(), queue = [], names = new Set();
    const editionPattern = /^\d{4}-\d{2}-\d{2}-(am|pm)\.html$/;
    const imagePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp)$/i;
    while (iter.hasNext()) {
      const file=iter.next(), name=file.getName();
      let path;
      if (name==='index.html' || name==='archive.json') path=name;
      else if (editionPattern.test(name)) path='editions/'+name;
      else if (imagePattern.test(name)) path='assets/'+name;
      else continue;
      if (names.has(path)) throw new Error('Duplicate queue path: '+path);
      names.add(path); queue.push({file:file,path:path});
    }
    if (!queue.length) return;
    const ref='/git/ref/heads/'+encodeURIComponent(branch);
    const head=api('get',ref).object.sha;
    const baseTree=api('get','/git/commits/'+head).tree.sha;
    const tree=api('get','/git/trees/'+baseTree+'?recursive=1');
    if (tree.truncated) throw new Error('Repository tree truncated; aborting safely');
    const known=new Map(tree.tree.filter(x=>x.type==='blob').map(x=>[x.path,x.sha]));
    const entries=[], paths=new Set(known.keys());
    function stage(path,bytes) {
      const sha=api('post','/git/blobs',{content:Utilities.base64Encode(bytes),encoding:'base64'}).sha;
      if (sha!==known.get(path)) entries.push({path:path,mode:'100644',type:'blob',sha:sha});
      paths.add(path);
    }
    function manifest(text) {
      const obj=JSON.parse(text), list=Array.isArray(obj)?obj:obj.editions;
      if (!Array.isArray(list)) throw new Error('Invalid archive schema');
      const map=new Map();
      list.forEach(x=>{
        if (!x || typeof x.path!=='string' || !x.path.startsWith('editions/') || !editionPattern.test(x.path.slice(9)))
          throw new Error('Invalid archive entry path');
        map.set(x.path,x);
      });
      return map;
    }
    let metadata=new Map();
    if (known.has('archive.json')) {
      const old=api('get','/git/blobs/'+known.get('archive.json'));
      metadata=manifest(Utilities.newBlob(Utilities.base64Decode(old.content.replace(/\s/g,''))).getDataAsString('UTF-8'));
    }
    // One batch shares one clock, so index.html and its editions agree on "now".
    const now=new Date();
    for (const item of queue) {
      const blob=item.file.getBlob();
      if (item.path==='archive.json') {
        manifest(blob.getDataAsString('UTF-8')).forEach((value,key)=>metadata.set(key,value));
      } else if (item.path==='index.html' || item.path.startsWith('editions/')) {
        // Keep favicon / OG tags on the published page regardless of the Drive source.
        // og:url names the page itself, so a shared edition unfurls with its own link, and
        // the share title opens with the page's own date, time and slot: an edition's name
        // for editions/YYYY-MM-DD-am|pm.html, the newest edition the page carries for
        // index.html (KST clock when the page names none).
        const html=blob.getDataAsString('UTF-8');
        const ogUrl=item.path==='index.html' ? NEWS_SITE_URL : NEWS_SITE_URL + item.path;
        const title=item.path==='index.html' ? newsIndexTitle(html, now) : newsEditionTitle(item.path);
        const patched=prepareNewsHtml(html, ogUrl, title);
        if (patched===html) stage(item.path,blob.getBytes());
        else stage(item.path,Utilities.newBlob(patched,'text/html',item.file.getName()).getBytes());
      } else stage(item.path,blob.getBytes());
    }
    const editions=Array.from(paths).filter(path=>path.startsWith('editions/') && editionPattern.test(path.slice(9)))
      .sort((a,b)=>b.localeCompare(a)).map(path=>{
        const name=path.slice(9,-5), date=name.slice(0,10), slot=name.slice(11);
        return Object.assign({title:date+' '+slot.toUpperCase()},metadata.get(path)||{}, {path:path,date:date,slot:slot});
      });
    stage('archive.json',Utilities.newBlob(JSON.stringify({editions:editions},null,2)+'\n').getBytes());
    if (entries.length) {
      const newTree=api('post','/git/trees',{base_tree:baseTree,tree:entries}).sha;
      // Own the batch commit as HD2 <chunxiang2022@gmail.com>. Without this the API
      // attributes author/committer to the token's account, so automated publishes and
      // hand-made commits showed different authors. committer defaults to author on
      // GitHub, but both are sent so the pair can never drift. date is optional
      // (GitHub uses "now" otherwise); it is sent in the documented UTC
      // YYYY-MM-DDTHH:MM:SSZ form, milliseconds dropped, and shared by both identities.
      const commitDate=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
      const commitIdentity={name:'HD2',email:'chunxiang2022@gmail.com',date:commitDate};
      const commit=api('post','/git/commits',{message:'Publish news batch',tree:newTree,parents:[head],author:commitIdentity,committer:commitIdentity}).sha;
      api('patch','/git/refs/heads/'+encodeURIComponent(branch),{sha:commit,force:false});
      console.log('Published commit '+commit);
    } else console.log('No content changes');
    // Retain originals. Move only after the Git ref update succeeded (or no changes).
    const completed=folder.getFoldersByName('_published');
    const done=completed.hasNext()?completed.next():folder.createFolder('_published');
    queue.forEach(item=>item.file.moveTo(done));
    // This confirms GitHub commit only, not GitHub Pages deployment success.
  } finally {lock.releaseLock();}
}
