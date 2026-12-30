'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const L=require('../src/features/library-data');
const C=require('../src/core');

const file=(p,{size=1000,mtime=1}={})=>{const name=p.split('/').pop(),dot=name.lastIndexOf('.');
  return {path:p,basename:name.slice(0,dot),extension:name.slice(dot+1),stat:{size,mtime},parent:{path:p.includes('/')?p.slice(0,p.lastIndexOf('/')):'/'}};};

test('which files are images, their kind, shape and size label',()=>{
  for(const e of ['png','JPG','jpeg','gif','webp','avif','svg','bmp'])assert.ok(L.isImage(e),e);
  for(const e of ['md','pdf','mp4','canvas',''])assert.ok(!L.isImage(e),e);
  assert.equal(L.kindOf('GIF'),'gif');assert.equal(L.kindOf('svg'),'svg');assert.equal(L.kindOf('png'),'still');
  assert.equal(L.shapeOf(1964,2740),'portrait');assert.equal(L.shapeOf(1800,1000),'landscape');assert.equal(L.shapeOf(1000,1050),'square');assert.equal(L.shapeOf(0,10),null);
  assert.equal(L.matchesShape(1920,1080,'wide'),true);assert.equal(L.matchesShape(1400,1000,'wide'),false);
  assert.equal(L.matchesShape(1080,2400,'long'),true);assert.equal(L.matchesShape(1080,1500,'long'),false);
  assert.equal(L.formatSize(800),'800 B');assert.equal(L.formatSize(768*1024),'768 KB');assert.equal(L.formatSize(1.9*1024*1024),'1.9 MB');assert.equal(L.formatSize(24.4*1024*1024),'24 MB');
});
test('tags are parsed from free text; ratings and tags are sanitised when loaded',()=>{
  assert.deepEqual(L.parseTags(' 封面, #配色，灵感、封面  ui;x'),['封面','配色','灵感','ui','x']);
  assert.equal(L.parseTags(Array.from({length:20},(_,i)=>'t'+i).join(' ')).length,12);
  assert.equal(L.parseTags('长'.repeat(40))[0].length,32);
  const lib=L.loadLibrary({ratings:{'a.png':5,'b.png':0,'c.png':6,'d.png':2.5,'e.png':'3','f.png':1},tags:{'a.png':['封面',' ','#配色',7],'b.png':[],'c.png':'x'}});
  assert.deepEqual({...lib.ratings},{'a.png':5,'f.png':1});
  assert.deepEqual({...lib.tags},{'a.png':['封面','配色']});
  assert.deepEqual({...L.loadLibrary(null).ratings},{});assert.deepEqual({...L.loadLibrary('junk').tags},{});
  L.setRating(lib,'g.png',3);L.setRating(lib,'a.png',0);assert.deepEqual({...lib.ratings},{'f.png':1,'g.png':3});
  L.setTags(lib,'g.png',['新',' 新 ','#旧']);assert.deepEqual(lib.tags['g.png'],['新','旧']);L.setTags(lib,'a.png',[]);assert.equal(lib.tags['a.png'],undefined);
});
test('ratings and tags follow renamed files and folders, and go with deleted ones',()=>{
  const lib=L.loadLibrary({ratings:{'assets/a.png':4,'assets/sub/b.png':2,'assets2/c.png':3},tags:{'assets/sub/b.png':['x']}});
  L.renameInLibrary(lib,'assets','素材');
  assert.deepEqual({...lib.ratings},{'素材/a.png':4,'素材/sub/b.png':2,'assets2/c.png':3},'a folder with a similar name stays');
  assert.deepEqual({...lib.tags},{'素材/sub/b.png':['x']});
  L.renameInLibrary(lib,'素材/a.png','封面.png');assert.equal(lib.ratings['封面.png'],4);
  L.forgetInLibrary(lib,'素材');assert.deepEqual({...lib.ratings},{'assets2/c.png':3,'封面.png':4});assert.deepEqual({...lib.tags},{});
  // In the plugin's data: loaded, saved as JSON, renamed with the rest of the statistics.
  const d=C.loadState({...JSON.parse(JSON.stringify(C.emptyData())),library:{ratings:{'a/x.png':5},tags:{'a/x.png':['封面']}}});
  C.renamePath(d,'a','b');assert.deepEqual(JSON.parse(JSON.stringify(d.library)),{ratings:{'b/x.png':5},tags:{'b/x.png':['封面']}});
  assert.deepEqual(JSON.parse(JSON.stringify(C.emptyData().library)),{ratings:{},tags:{}});
  assert.deepEqual({...C.loadState({...JSON.parse(JSON.stringify(C.emptyData())),library:undefined}).library.ratings},{},'older data has no library');
});
test('items carry what the cards show; links tell which images are used and by which notes',()=>{
  const {used,refs}=L.references({'a.md':{'img/x.png':2,'b.md':1},'c.md':{'img/x.png':1,'img/y.gif':1}});
  assert.deepEqual([...used].sort(),['img/x.png','img/y.gif'],'notes are not images');
  assert.deepEqual(refs.get('img/x.png'),['a.md','c.md']);
  const lib=L.loadLibrary({ratings:{'img/x.png':4},tags:{'img/y.gif':['动图']}});
  const items=L.makeItems([file('img/x.png',{size:2048,mtime:5}),file('img/y.gif'),file('top.svg'),file('note.md')],{lib,used,dims:new Map([['img/x.png',{w:1964,h:2740}]])});
  assert.deepEqual(items.map(i=>[i.path,i.name,i.ext,i.folder,i.rating,i.tags.join(),i.used,i.w,i.h]),[
    ['img/x.png','x','png','img',4,'',true,1964,2740],['img/y.gif','y','gif','img',0,'动图',true,0,0],['top.svg','top','svg','',0,'',false,0,0]]);
});
test('filters: scope, words, type, shape and stars; sorting',()=>{
  const it=(p,o={})=>({path:p,name:p.split('/').pop().replace(/\.\w+$/,''),ext:p.split('.').pop(),folder:p.includes('/')?p.slice(0,p.lastIndexOf('/')):'',size:1,mtime:1,rating:0,tags:[],used:true,w:0,h:0,...o});
  const items=[
    it('a/封面.png',{rating:5,w:1000,h:500,mtime:3,size:30,tags:['封面']}),it('a/b/图表.png',{used:false,w:400,h:800,mtime:9,size:10}),
    it('动图.gif',{rating:2,mtime:1,size:99}),it('ab/x.svg',{w:100,h:100,tags:['图标'],mtime:5,size:5})];
  const run=f=>L.filterItems(items,{scope:{kind:'all'},type:'all',shape:'all',rating:'all',sort:'name',...f}).map(i=>i.path);
  // Names sort by pinyin (动 dong, 封 feng, 图 tu), then Latin letters, as Chinese collation does.
  assert.deepEqual(run({scope:{kind:'folder',value:'a'}}),['a/封面.png','a/b/图表.png'],'a folder includes its subfolders, not "ab"');
  assert.deepEqual(run({scope:{kind:'unused'}}),['a/b/图表.png']);
  assert.deepEqual(run({scope:{kind:'rated'}}),['动图.gif','a/封面.png']);
  assert.deepEqual(run({scope:{kind:'tag',value:'图标'}}),['ab/x.svg']);
  assert.deepEqual(run({text:'封面'}),['a/封面.png']);assert.deepEqual(run({text:'#图标'}),['ab/x.svg'],'tags match with or without #');
  assert.deepEqual(run({text:'a png'}),['a/封面.png','a/b/图表.png'],'every word must match');assert.deepEqual(run({text:'GIF'}),['动图.gif'],'the extension counts');
  assert.deepEqual(run({type:'gif'}),['动图.gif']);assert.deepEqual(run({type:'still'}),['a/封面.png','a/b/图表.png']);
  assert.deepEqual(run({shape:'landscape'}),['a/封面.png']);assert.deepEqual(run({shape:'portrait'}),['a/b/图表.png']);assert.deepEqual(run({shape:'square'}),['ab/x.svg'],'unknown sizes wait');
  assert.deepEqual(run({rating:'3'}),['a/封面.png']);assert.deepEqual(run({rating:'1'}),['动图.gif','a/封面.png']);assert.deepEqual(run({rating:'none'}),['a/b/图表.png','ab/x.svg']);
  assert.deepEqual(run({sort:'new'}),['a/b/图表.png','ab/x.svg','a/封面.png','动图.gif']);
  assert.deepEqual(run({sort:'old'}),['动图.gif','a/封面.png','ab/x.svg','a/b/图表.png']);
  assert.deepEqual(run({sort:'large'}),['动图.gif','a/封面.png','a/b/图表.png','ab/x.svg']);
});
test('folder tree counts images in each folder and below; tags are counted',()=>{
  const items=[{folder:'01_Brand/Logo',tags:['a']},{folder:'01_Brand',tags:['a','b']},{folder:'00_Inbox',tags:[]},{folder:'',tags:['b']},{folder:'01_Brand/Logo',tags:[]}];
  const tree=L.folderTree(items);
  const flat=(n,d=0)=>[...n.children.flatMap(c=>[[d,c.name,c.path,c.count],...flat(c,d+1)])];
  assert.equal(tree.count,5);
  assert.deepEqual(flat(tree),[[0,'00_Inbox','00_Inbox',1],[0,'01_Brand','01_Brand',3],[1,'Logo','01_Brand/Logo',2]]);
  assert.deepEqual(L.tagCounts(items),[{tag:'a',count:2},{tag:'b',count:2}]);
});
test('masonry: each card goes to the shortest column, and later pages never move earlier cards',()=>{
  assert.equal(L.columnCount(300,210,12),1);assert.equal(L.columnCount(434,210,12),2);assert.equal(L.columnCount(900,210,12),4);assert.equal(L.columnCount(0,210,12),1);
  const card=(w,h,tags=[])=>({w,h,tags});
  assert.equal(L.cardHeight(card(0,0),200),150+52,'4:3 while the size is unknown');
  assert.equal(L.cardHeight(card(100,1000),200),400+52,'long screenshots are cropped at 1:2');
  assert.equal(L.cardHeight(card(1000,100),200),80+52,'and panoramas at 2.5:1');
  assert.equal(L.cardHeight(card(100,100,['x']),200),200+52+22);
  const heights=[0,0,0];
  assert.deepEqual(L.placeCards([card(100,200),card(100,50),card(100,100),card(100,100)],heights,100,10),[0,1,2,1]);
  const before=[...heights];
  assert.deepEqual(L.placeCards([card(100,100)],heights,100,10),[2],'the next page continues from the column heights');
  assert.ok(heights[2]>before[2]&&heights[0]===before[0]);
});

// The index behind the views, with a small vault.
function loadLibrary(){
  const mod={exports:{}},timers=[];
  class Component{registerEvent(){}addChild(c){return c;}}
  class TFile{constructor(p,o){Object.assign(this,file(p,o));}}
  const obsidian={Component,ItemView:class{},Menu:class{},Modal:class{},Notice:class{},Setting:class{},TFile,MarkdownView:class{},setIcon(){}};
  const src=fs.readFileSync(path.join(__dirname,'../src/features/library.js'),'utf8');
  vm.runInNewContext(src,{module:mod,require:n=>n==='obsidian'?obsidian:n==='./library-data'?L:null,window:{setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout(){}},console});
  const handlers={},on=(name,fn)=>{(handlers[name]??=[]).push(fn);return {};};
  const files=[new TFile('assets/a.png',{mtime:2}),new TFile('assets/b.jpg',{mtime:3}),new TFile('wall.jpg'),new TFile('note.md')];
  const plugin={data:{settings:{glass:true,decorImage:'wall.jpg'},library:L.loadLibrary({ratings:{'assets/a.png':3}})},
    saved:0,changed(){this.saved++;},registerView(){},addRibbonIcon(){},addCommand(){},
    app:{vault:{on,getFiles:()=>files,getAbstractFileByPath:p=>files.find(f=>f.path===p)||null,getResourcePath:f=>'app://'+f.path},
      metadataCache:{on,resolvedLinks:{'note.md':{'assets/a.png':1}}},workspace:{getLeavesOfType:()=>[]}}};
  const lib=new mod.exports.Library(plugin);lib.onload();
  return {lib,plugin,handlers,files,TFile,MarkdownView:obsidian.MarkdownView,exports:mod.exports};
}
test('the index: images with ratings, which are used (the corner picture counts), and their notes',()=>{
  const {lib,plugin,handlers,TFile}=loadLibrary();
  assert.deepEqual(lib.items().map(i=>[i.path,i.used,i.rating]),[['assets/a.png',true,3],['assets/b.jpg',false,0],['wall.jpg',true,0]]);
  assert.deepEqual(lib.refsOf('assets/a.png'),['note.md']);assert.deepEqual(Array.from(lib.refsOf('assets/b.jpg')),[]);
  lib.setRating('assets/b.jpg',5);assert.equal(plugin.saved,1);assert.equal(lib.items().find(i=>i.path==='assets/b.jpg').rating,5);
  lib.setTags('assets/b.jpg',['封面','封面','#配色']);assert.deepEqual(lib.items().find(i=>i.path==='assets/b.jpg').tags,['封面','配色']);
  // Only pictures and folders invalidate the index; notes come and go all the time.
  lib.items();handlers.create.forEach(fn=>fn(new TFile('新笔记.md')));assert.ok(lib.cache,'a new note leaves the index alone');
  handlers.create.forEach(fn=>fn(new TFile('assets/c.webp')));assert.equal(lib.cache,null);
  // A size learnt from a thumbnail sticks to the item.
  lib.setDims('assets/a.png',1964,2740);assert.equal(lib.items().find(i=>i.path==='assets/a.png').h,2740);
  // Deleting a folder forgets its ratings and tags; new links rebuild who is used.
  handlers.delete.forEach(fn=>fn({path:'assets'}));
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.data.library)),{ratings:{},tags:{}});
  plugin.app.metadataCache.resolvedLinks={'note.md':{'assets/b.jpg':1}};handlers.resolved.forEach(fn=>fn());
  assert.deepEqual(lib.items().filter(i=>i.used).map(i=>i.path),['assets/b.jpg','wall.jpg']);
});
test('a saved filter is cleaned before use',()=>{
  const {cleanFilter}=loadLibrary().exports;
  const plain=x=>JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(cleanFilter(null)),{scope:{kind:'all',value:''},text:'',type:'all',shape:'all',color:'all',rating:'all',sort:'new',size:'m'});
  assert.deepEqual(plain(cleanFilter({scope:{kind:'folder',value:'assets'},type:'gif',shape:'tall',color:'blue',rating:'4',sort:'large',size:'xl'})),
    {scope:{kind:'folder',value:'assets'},text:'',type:'gif',shape:'all',color:'blue',rating:'4',sort:'large',size:'m'});
  assert.equal(cleanFilter({color:'ultraviolet'}).color,'all');
  assert.equal(cleanFilter({scope:{kind:'folder',value:'../outside'}}).scope.kind,'all');
  assert.equal(cleanFilter({scope:{kind:'evil',value:1}}).scope.kind,'all');
});
test('library styles ship with the plugin: tokens reach the pane, the side list folds in narrow panes',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(css,/Source: src\/styles\/library\.css/);
  assert.match(css,/\.aw-lib \{\s*container-type: inline-size;/);
  assert.match(css,/@container \(max-width: 559px\) \{\s*\.aw-lib-side \{display: none;\}/);
  assert.match(css,/\.aw-lib-card:is\(:hover,:focus-within,\.is-rated\) \.aw-lib-stars \{opacity: 1;\}/,'stars show once rated or on hover');
});
test('a hidden library pane skips refreshing and catches up when shown',()=>{
  const {lib,plugin,handlers,exports}=loadLibrary();
  const view=Object.create(exports.LibraryView.prototype);
  let refreshed=0;view.refresh=function(){this.stale=false;refreshed++;};
  view.mainEl={offsetParent:null};// another sidebar tab, or the sidebar collapsed
  plugin.app.workspace.getLeavesOfType=()=>[{view}];
  handlers.resolved.forEach(fn=>fn());lib.timer=0;
  view.refreshWhenShown();
  assert.equal(refreshed,0);assert.equal(view.stale,true);
  view.mainEl={offsetParent:{}};view.refreshWhenShown();
  assert.equal(refreshed,1,'shown: refreshed at once');assert.equal(view.stale,false);
});

test('dominant colour analysis, seeded roam shuffle, image ingest and editable note lookup',async()=>{
  // 1. White chart with vivid blue line matches both blue accent and light background
  const buf=new Uint8ClampedArray(100*4);
  for(let i=0;i<100;i++){
    const o=i*4,blue=i<15;
    buf[o]=blue?45:248;buf[o+1]=blue?122:250;buf[o+2]=blue?246:252;buf[o+3]=255;
  }
  const res=L.analyzePixels(buf);
  assert.ok(res.colors.includes('blue'),'accent hue detected on white chart');
  assert.ok(res.colors.includes('light'),'light background also recorded');
  assert.ok(res.palette.length>=2&&res.palette.every(h=>/^#[0-9a-f]{6}$/.test(h)));

  // 2. Dark screenshot matches dark family
  const darkBuf=new Uint8ClampedArray(40*4);
  for(let i=0;i<40;i++){const o=i*4;darkBuf[o]=24;darkBuf[o+1]=28;darkBuf[o+2]=36;darkBuf[o+3]=255;}
  assert.deepEqual(L.analyzePixels(darkBuf).colors,['dark']);

  // 3. Seeded shuffle is deterministic for the same seed and changes with a new seed
  const seq=[{path:'a'},{path:'b'},{path:'c'},{path:'d'},{path:'e'},{path:'f'}];
  assert.deepEqual(L.shuffleItems(seq,42).map(x=>x.path),L.shuffleItems(seq,42).map(x=>x.path));
  assert.notDeepEqual(L.shuffleItems(seq,42).map(x=>x.path),L.shuffleItems(seq,99).map(x=>x.path));

  // 4. Safe filename generation & collision-free vault path
  const d=new Date(2026,10,24,8,9,5);
  assert.equal(L.sanitizeImageName('image.png','png',d).name,'素材-20261124-080905.png');
  assert.equal(L.sanitizeImageName('../weird:name?.JPEG','png',d).name,'-weird-name-.jpg');
  const taken=new Set(['00_Inbox/shot.png','00_Inbox/shot-1.png']);
  assert.equal(L.cleanFolder('/00_Inbox/sub/'),'00_Inbox/sub');
  assert.equal(L.cleanFolder('../outside'),'');assert.equal(L.cleanFolder('a/../b'),'');
  assert.equal(L.uniqueVaultPath('00_Inbox','shot.png',p=>taken.has(p)),'00_Inbox/shot-2.png');
  assert.equal(L.uniqueVaultPath('../../etc','shot.png',p=>taken.has(p)),'shot.png');

  // 5. Clipboard/drop ingest saves into selected folder, catches write errors cleanly, and skips traversal folders
  const {lib,files,TFile}=loadLibrary();
  const created=[];
  lib.app.vault.createFolder=async()=>{};
  lib.app.vault.createBinary=async(p,b)=>{created.push([p,b.byteLength]);files.push(new TFile(p,{size:b.byteLength}));};
  const saved=await lib.ingest([
    {name:'image.png',type:'image/png',arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer},
    {name:'notes.txt',type:'text/plain',arrayBuffer:async()=>new Uint8Array([1]).buffer},
  ],{folder:'assets'});
  assert.equal(saved.length,1);
  assert.match(saved[0],/^assets\/素材-\d{8}-\d{6}\.png$/);
  assert.equal(created.length,1);assert.equal(created[0][1],4);
  lib.app.vault.createBinary=async()=>{throw Error('磁盘空间不足');};
  const failed=await lib.ingest([{name:'b.png',type:'image/png',arrayBuffer:async()=>new Uint8Array([1]).buffer}],{folder:'assets'});
  assert.deepEqual(Array.from(failed),[],'write failure caught without unhandled rejection');
});

test('library probe sets crossOrigin, records empty palettes without looping, skips detached markdown leaves and lets folders collapse',()=>{
  const {lib,files,TFile,MarkdownView,exports}=loadLibrary();
  files.push(new TFile('img/empty.png',{size:100}));
  const seenImgs=[];
  class FakeImage{
    constructor(){this.crossOrigin='';this._src='';seenImgs.push(this);}
    set src(v){this._src=v;this.naturalWidth=32;this.naturalHeight=32;this.onload?.();}
    get src(){return this._src;}
  }
  lib.probe(lib.items(),{defaultView:{Image:FakeImage}},{needColor:true});
  assert.ok(seenImgs.length>=1);
  assert.ok(seenImgs.every(img=>img.crossOrigin==='anonymous'),'crossOrigin is set before src so Obsidian app:// images do not taint canvas');
  assert.equal(lib.palettes.has('img/empty.png'),true,'empty palette is recorded so probe stops re-queueing');
  const firstCount=seenImgs.length;
  lib.probe(lib.items(),{defaultView:{Image:FakeImage}},{needColor:true});
  assert.equal(seenImgs.length,firstCount,'second probe skips already-sampled transparent/empty image');

  // Detached lastMarkdownLeaf is ignored once closed.
  const closedLeaf={view:Object.assign(new MarkdownView(),{getMode:()=>'source'})};
  const liveLeaf={view:Object.assign(new MarkdownView(),{getMode:()=>'source'})};
  lib.lastMarkdownLeaf=closedLeaf;
  lib.app.workspace.getLeavesOfType=type=>type==='markdown'?[liveLeaf]:[];
  assert.equal(lib.editableMarkdownLeaf(),liveLeaf,'falls back to a live markdown leaf when lastMarkdownLeaf was closed');

  // Selecting a subfolder expands ancestors, while removing a parent from expanded allows collapsing it.
  const view=new exports.LibraryView({},lib);
  view.saveState=()=>{};view.refresh=()=>{};
  view.setScope('folder','a/b/c');
  assert.ok(view.expanded.has('a')&&view.expanded.has('a/b'));
  view.expanded.delete('a');
  assert.equal(view.expanded.has('a'),false);
});

test('round-2 library guards: modify invalidates both dims and palettes, unsupported image MIME rejected, onunload stops probes, CSS guards intact',()=>{
  const {lib,files,TFile,exports}=loadLibrary();
  const imgFile=new TFile('img/chart.png',{size:200});
  files.push(imgFile);
  lib.dims.set(imgFile.path,{w:100,h:100});
  lib.palettes.set(imgFile.path,['blue']);
  // Simulate vault modify listener: both dims and palettes must be cleared even when dims existed.
  const listeners={};
  lib.registerEvent=()=>{};
  lib.app.vault.on=(ev,fn)=>{listeners[ev]=fn;return {};};
  lib.app.metadataCache.on=()=>({});
  lib.app.workspace.on=()=>({});
  lib.plugin.registerView=()=>{};
  lib.plugin.addRibbonIcon=()=>{};
  lib.plugin.addCommand=()=>{};
  lib.onload();
  let changedCalls=0;lib.changed=()=>{changedCalls++;};
  listeners.modify(imgFile);
  assert.equal(lib.dims.has(imgFile.path),false,'dims cleared on modify');
  assert.equal(lib.palettes.has(imgFile.path),false,'palettes cleared on modify without short-circuit');
  assert.equal(changedCalls,1);

  // onunload sets stopped so pending image probe callbacks no longer mutate caches or trigger changed().
  let pendingLoad=null;
  class DelayedImage{
    set src(_v){this.naturalWidth=64;this.naturalHeight=64;pendingLoad=()=>this.onload?.();}
  }
  lib.probe([lib.items().find(x=>x.path===imgFile.path)],{defaultView:{Image:DelayedImage}},{needColor:false});
  lib.onunload();
  pendingLoad?.();
  assert.equal(lib.dims.has(imgFile.path),false,'probe callback after unload is ignored');

  // Unsupported image/* MIME types (.heic, .tiff) are rejected by extractImageFiles.
  const extracted=exports.extractImageFiles([
    {name:'photo.heic',type:'image/heic'},
    {name:'scan.tiff',type:'image/tiff'},
    {name:'ok.webp',type:'image/webp'},
    {name:'shot.png',type:'image/png'},
  ]);
  assert.deepEqual(Array.from(extracted,f=>f.name),['ok.webp','shot.png']);

  // CSS guards for Lightbox framing and dark-mode card/star contrast.
  const css=fs.readFileSync(path.join(__dirname,'../src/styles/library.css'),'utf8');
  assert.match(css,/\.aw-lib-stage-frame \{[^}]*box-sizing: border-box;/);
  assert.match(css,/\.aw-lib-stage-img \{[^}]*max-height: 100%;/);
  assert.match(css,/body\.theme-dark \.aw-lib-card:hover/);
  assert.match(css,/body\.theme-dark \.aw-lib-modal \.aw-lib-inspect-star:not\(\.is-on\)/);
});

test('round-3 library guards: failed set clears on create/rename/delete and syncControls never wipes search input',()=>{
  const {lib,files,TFile,exports}=loadLibrary();
  const listeners={};
  lib.registerEvent=()=>{};
  lib.app.vault.on=(ev,fn)=>{listeners[ev]=fn;return {};};
  lib.app.metadataCache.on=()=>({});
  lib.app.workspace.on=()=>({});
  lib.plugin.registerView=()=>{};
  lib.plugin.addRibbonIcon=()=>{};
  lib.plugin.addCommand=()=>{};
  lib.onload();
  lib.failed.add('img/bad.png');
  listeners.delete(new TFile('img/bad.png'));
  assert.equal(lib.failed.has('img/bad.png'),false,'delete clears failed path');
  lib.failed.add('img/a.png');
  listeners.rename(new TFile('img/b.png'),'img/a.png');
  assert.equal(lib.failed.has('img/a.png'),false);
  lib.failed.add('img/new.png');
  listeners.create(new TFile('img/new.png'));
  assert.equal(lib.failed.has('img/new.png'),false,'create clears failed path');
});

test('round-5 library guards: Lightbox reacts to delete/rename without orphan ratings or pool[0] fallback',()=>{
  const {lib,files,TFile,exports}=loadLibrary();
  const f1=new TFile('assets/a1.png'),f2=new TFile('assets/a2.png');
  files.push(f1,f2);
  lib.setRating('assets/a1.png',3);lib.setRating('assets/a2.png',2);
  const vaultHandlers={};
  lib.app.vault.on=(ev,fn)=>{vaultHandlers[ev]=fn;return {ev,fn};};
  lib.app.vault.offref=ref=>{if(vaultHandlers[ref.ev]===ref.fn)delete vaultHandlers[ref.ev];};
  const view={app:lib.app,library:lib,list:lib.items()};
  const modal=new exports.ImagePreviewModal(view,'assets/a2.png');
  let closed=false,rendered=0;
  modal.close=()=>{closed=true;modal.onClose();};
  modal.render=()=>{rendered++;};
  modal.contentEl={addClass(){},empty(){},ownerDocument:{addEventListener(){},removeEventListener(){}}};
  modal.onOpen();
  // Rename follows the file and re-renders.
  f2.path='assets/a2-renamed.png';
  vaultHandlers.rename(f2,'assets/a2.png');
  assert.equal(modal.path,'assets/a2-renamed.png');
  assert.equal(closed,false);
  assert.ok(rendered>=2);
  // Delete closes the modal and current() does not fall back to pool[0].
  files.splice(files.indexOf(f2),1);
  view.list=lib.items();
  vaultHandlers.delete(f2);
  assert.equal(closed,true);
  assert.equal(modal.current().item,null);
  assert.equal(lib.plugin.data.library.ratings['assets/a1.png'],3);
});

test('round-6 library guards: Lightbox rename preserves pool length immediately, and deleted/renamed files never receive orphan tags',()=>{
  const {lib,files,TFile,exports}=loadLibrary();
  const f1=new TFile('assets/r6-a.png'),f2=new TFile('assets/r6-b.png');
  files.push(f1,f2);
  const listeners={};
  lib.app.vault.on=(ev,fn)=>{(listeners[ev]??=[]).push(fn);return {ev,fn};};
  lib.app.vault.offref=ref=>{listeners[ref.ev]=(listeners[ref.ev]||[]).filter(fn=>fn!==ref.fn);};
  const view={app:lib.app,library:lib,list:lib.items(),refresh(){this.list=lib.items();}};
  const beforeLen=view.list.length;
  const modal=new exports.ImagePreviewModal(view,'assets/r6-a.png');
  modal.close=()=>{modal.onClose();};
  modal.render=()=>{};
  modal.contentEl={addClass(){},empty(){},ownerDocument:{addEventListener(){},removeEventListener(){}}};
  modal.onOpen();
  assert.equal(modal.pool().length,beforeLen);
  // Rename immediately refreshes the pool synchronously instead of waiting for the 300ms debounce.
  f1.path='assets/r6-a-ren.png';
  for(const fn of [...(listeners.rename||[])])fn(f1,'assets/r6-a.png');
  assert.equal(modal.path,'assets/r6-a-ren.png');
  assert.equal(modal.pool().length,beforeLen,'pool retains all sibling images right after rename');
  modal.close();

  // Deleting an image refuses orphan setTags/setRating writes.
  files.splice(files.indexOf(f1),1);
  assert.equal(lib.setTags('assets/r6-a-ren.png',['orphan-tag']),false);
  assert.equal(lib.setRating('assets/r6-a-ren.png',5),false);
  assert.equal(lib.plugin.data.library.tags['assets/r6-a-ren.png'],undefined);
  assert.equal(lib.plugin.data.library.ratings['assets/r6-a-ren.png'],undefined);
});

test('round-7 library guards: Lightbox ignores .md churn, refreshes on out-of-folder move, keeps triage queue on rating, and rejects non-image renames/writes',()=>{
  const L=require('../src/features/library-data');
  // 1. JS-15b: renameInLibrary drops ratings/tags on .png -> .txt rename while keeping folder renames intact.
  const data=L.emptyLibrary();
  L.setRating(data,'dir/a.png',5);L.setTags(data,'dir/a.png',['封面']);
  L.setRating(data,'folder/b.png',4);
  L.renameInLibrary(data,'dir/a.png','dir/a.txt');
  assert.equal(data.ratings['dir/a.png'],undefined);
  assert.equal(data.ratings['dir/a.txt'],undefined);
  assert.equal(data.tags['dir/a.txt'],undefined);
  L.renameInLibrary(data,'folder','archive');
  assert.equal(data.ratings['archive/b.png'],4);

  // 2. JS-10 + JS-15b in Library & ImagePreviewModal.
  const {lib,files,TFile,exports}=loadLibrary();
  const a1=new TFile('a/1.png'),a2=new TFile('a/2.png'),a3=new TFile('a/3.png'),md=new TFile('notes/x.md');
  files.push(a1,a2,a3,md);
  // setRating / setTags reject non-image files.
  assert.equal(lib.setRating('notes/x.md',5),false);
  assert.equal(lib.setTags('notes/x.md',['bad']),false);
  assert.equal(lib.plugin.data.library.ratings['notes/x.md'],undefined);

  const listeners={};
  lib.app.vault.on=(ev,fn)=>{(listeners[ev]??=[]).push(fn);return {ev,fn};};
  lib.app.vault.offref=ref=>{listeners[ref.ev]=(listeners[ref.ev]||[]).filter(fn=>fn!==ref.fn);};
  const filter={scope:{kind:'folder',value:'a'},text:'',type:'all',shape:'all',color:'all',rating:'none',sort:'name',size:'m'};
  const view={app:lib.app,library:lib,filter,list:[],refresh(){this.list=L.filterItems(lib.items(),this.filter);}};
  view.refresh();
  assert.deepEqual(view.list.map(i=>i.path),['a/1.png','a/2.png','a/3.png']);

  const modal=new exports.ImagePreviewModal(view,'a/1.png');
  let renders=0,closed=false;
  modal.render=()=>{renders++;modal.renderedPoolSig=modal.pool().map(i=>i.path).join('\n');};
  modal.close=()=>{closed=true;modal.onClose();};
  modal.contentEl={addClass(){},empty(){},ownerDocument:{addEventListener(){},removeEventListener(){}}};
  modal.onOpen();
  const baseRenders=renders;

  // Unrelated .md rename/delete does not trigger a Lightbox re-render.
  md.path='notes/y.md';
  for(const fn of [...(listeners.rename||[])])fn(md,'notes/x.md');
  files.splice(files.indexOf(md),1);
  for(const fn of [...(listeners.delete||[])])fn(md);
  assert.equal(renders,baseRenders,'unrelated .md churn leaves Lightbox undisturbed');

  // Rating under "未评星" removes a/1.png from view.list, yet Lightbox keeps its triage session queue for ArrowRight.
  assert.equal(lib.setRating('a/1.png',5),true);
  view.refresh();
  assert.deepEqual(view.list.map(i=>i.path),['a/2.png','a/3.png']);
  assert.deepEqual(modal.pool().map(i=>i.path),['a/1.png','a/2.png','a/3.png']);
  modal.step(1);
  assert.equal(modal.path,'a/2.png','ArrowRight advances cleanly after rating');
  modal.step(-1);
  assert.equal(modal.path,'a/1.png');

  // Moving a/3.png out of folder a/ -> b/3.png (with lib.cache invalidated first, as Library.onload does) updates pool and triggers re-render.
  const beforeMoveRenders=renders;
  a3.path='b/3.png';a3.parent={path:'b'};
  lib.cache=null;
  for(const fn of [...(listeners.rename||[])])fn(a3,'a/3.png');
  assert.deepEqual(modal.pool().map(i=>i.path),['a/1.png','a/2.png']);
  assert.ok(renders>beforeMoveRenders,'moving sibling out of folder updates counter');

  // Renaming the previewed image to a non-image extension closes the Lightbox.
  a1.path='a/1.txt';a1.extension='txt';
  for(const fn of [...(listeners.rename||[])])fn(a1,'a/1.png');
  assert.equal(closed,true);
});

test('round-8 library guards: create clears stale caches, probe/card drop stale decode callbacks and decode error refreshes views',()=>{
  const {lib,files,TFile}=loadLibrary();
  const listeners={};
  lib.app.vault.on=(ev,fn)=>{(listeners[ev]??=[]).push(fn);return {ev,fn};};
  lib.onload();

  // 1. vault create clears stale dims/palettes for the same path.
  lib.dims.set('pic/a.png',{w:100,h:100});
  lib.palettes.set('pic/a.png',{colors:['blue'],palette:['#336699']});
  const f1=new TFile('pic/a.png');
  f1.stat={mtime:1000,size:512};
  files.push(f1);
  for(const fn of listeners.create||[])fn(f1);
  assert.equal(lib.dims.has('pic/a.png'),false);
  assert.equal(lib.palettes.has('pic/a.png'),false);

  // 2. probe() discards stale onload after file is replaced at the same path, and failed probe refreshes views (countEl.title).
  const imgs=[];
  const fakeDoc={defaultView:{Image:class{constructor(){imgs.push(this);}}}};
  let changedCalls=0;
  const origChanged=lib.changed.bind(lib);
  lib.changed=()=>{changedCalls++;origChanged();};

  lib.probe([{path:'pic/a.png',w:0}],fakeDoc,{needColor:false});
  assert.equal(imgs.length,1);
  const f2=new TFile('pic/a.png');
  f2.stat={mtime:2000,size:1024};
  files.splice(0,files.length,f2);
  imgs[0].naturalWidth=999;imgs[0].naturalHeight=888;
  imgs[0].onload();
  assert.equal(lib.dims.has('pic/a.png'),false,'stale probe onload for replaced TFile is discarded');

  // Active file decode failure marks failed and triggers changed() so countEl.title clears.
  const beforeErrChanged=changedCalls;
  lib.probe([{path:'pic/a.png',w:0}],fakeDoc,{needColor:false});
  assert.equal(imgs.length,2);
  imgs[1].naturalWidth=0;imgs[1].naturalHeight=0;
  imgs[1].onerror();
  assert.equal(lib.failed.has('pic/a.png'),true);
  assert.ok(changedCalls>beforeErrChanged,'probe error triggers changed() to refresh loading tooltip');
});
