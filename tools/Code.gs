// HD2Lab News | Google Apps Script (V8)
// Script properties: GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO, DRIVE_FOLDER_ID.
// Set GITHUB_BRANCH optionally (default main). Run syncNewsToGitHub manually once,
// then installNewsTrigger once. Publish only public-ready content to the queue.
// Supported: YYYY-MM-DD-am.html / YYYY-MM-DD-pm.html, index.html, JPG/JPEG/PNG/WebP,
// and optional archive.json with {editions:[{path,title,...}]} or an array.
// Archive is rebuilt from actual edition paths; no source files are deleted.
function installNewsTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'syncNewsToGitHub')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncNewsToGitHub').timeBased().everyMinutes(10).create();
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
    for (const item of queue) {
      const blob=item.file.getBlob();
      if (item.path==='archive.json') {
        manifest(blob.getDataAsString('UTF-8')).forEach((value,key)=>metadata.set(key,value));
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
      const commit=api('post','/git/commits',{message:'Publish news batch',tree:newTree,parents:[head]}).sha;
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
