'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const format=require('../src/features/figure-format');
const edit=require('../src/features/figure-edit');
test('wiki image syntax stays two lines, replaces an existing size and preserves aliases',()=>{
  assert.equal(format.figureMarkdown('![[附件/损失.png|320]]','图 1 · 损失曲线','640','center'),'> [!figure|center] 图 1 · 损失曲线\n> ![[附件/损失.png|640]]');
  assert.equal(format.figureMarkdown('![[附件/损失.png|训练曲线|320]]','图 1','500','center'),'> [!figure|center] 图 1\n> ![[附件/损失.png|训练曲线|500]]');
  assert.equal(format.figureMarkdown('![[附件/损失.png|训练曲线|320]]','','','center'),'> [!figure|center]\n> ![[附件/损失.png|训练曲线]]');
});
test('Markdown images preserve escaped URLs, parentheses in paths and alt text; original size is supported',()=>{
  assert.equal(format.figureMarkdown('![曲线|320](assets/loss%20plot.png)','结果','','left'),'> [!figure|left] 结果\n> ![曲线](assets/loss%20plot.png)');
  assert.equal(format.figureMarkdown('![曲线|320](assets/shot(1).png)','结果','480','left'),'> [!figure|left] 结果\n> ![曲线|480](assets/shot(1).png)');
  assert.match(format.figureMarkdown('![[a.png|200]]','结果','', 'right'),/!\[\[a.png\]\]/);
});
test('invalid sizes/references are rejected, empty captions are allowed, and caption newlines cannot break the callout',()=>{
  for(const width of ['-1','0','5000','abc','10%'])assert.throws(()=>format.figureMarkdown('![[a.png]]','caption',width));
  assert.throws(()=>format.figureMarkdown('[[note]]','caption'));
  assert.throws(()=>format.figureMarkdown('![[a.png]] ![[b.png]]','caption'));
  assert.throws(()=>format.figureMarkdown('![a](a.png) ![b](b.png)','caption'));
  assert.equal(format.figureMarkdown('![[a.png]]',''),'> [!figure|center]\n> ![[a.png|640]]');
  assert.equal(format.figureMarkdown('![[a.png]]','第一行\n第二行').split('\n').length,2);
});
test('insertion separates a figure from adjacent text without excessive blank lines',()=>{
  assert.equal(format.spacedFigure('正文','后文','FIG'),'\n\nFIG\n\n');
  assert.equal(format.spacedFigure('正文\n\n','\n\n后文','FIG'),'FIG');
  assert.equal(format.spacedFigure('','','FIG'),'FIG\n');
});
function fixture(init={}) {
  const notices=[],created=[],files=new Map();let content=init.content??'正文',selection=init.selection??'',changedFile=false;
  const from=init.from??{line:0,ch:2},to=init.to??{line:0,ch:2};
  class Modal {constructor(app){this.app=app;this.contentEl={empty(){}};}close(){this.onClose();}}
  class TFile {constructor(path){this.path=path;this.extension='md';}}
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/features/figures.js'),'utf8'),{
    module:mod,require:name=>name==='obsidian'?{Component:class{},Modal,FuzzySuggestModal:class{},Setting:class{},Notice:class{constructor(t){notices.push(t);}},TFile}:name==='./figure-edit'?edit:format
  });
  const source=new TFile('笔记/a.md');const existing=new TFile('附件/old.png');files.set(existing.path,existing);
  const feature={stopped:false,modals:new Set(),app:{vault:{getAbstractFileByPath:p=>files.get(p),createBinary:async(p,bytes)=>{
    created.push([p,bytes]);const file=new TFile(p);files.set(p,file);return file;
  }},fileManager:{getAvailablePathForAttachment:async name=> '附件/'+name,generateMarkdownLink:file=>`[[${file.path}]]`}}};
  const ctx={get file(){return changedFile?null:source;}};
  const linesOf=()=>content.split('\n');
  const offsetOf=pos=>{const ls=linesOf();let o=0;for(let i=0;i<pos.line;i++)o+=ls[i].length+1;return o+pos.ch;};
  const editor={
    getValue:()=>content,getSelection:()=>selection,
    getCursor:which=>which==='to'?to:from,
    getRange:(a,b)=>content.slice(offsetOf(a),offsetOf(b)),
    lastLine:()=>linesOf().length-1,getLine:i=>linesOf()[i]||'',
    replaceRange:(value,a=from,b=to)=>{content=content.slice(0,offsetOf(a))+value+content.slice(offsetOf(b));},
    focus(){},
  };
  const modal=new mod.exports.FigureModal(feature,editor,ctx);modal.caption='图 1 · 测试';modal.insertButton={setDisabled(){}};
  return {modal,feature,editor,existing,created,notices,convertSelection:mod.exports.convertSelection,Figures:mod.exports.Figures,get content(){return content;},change(){content+='外部编辑';},switchFile(){changedFile=true;}};
}
test('existing image insertion adds a native figure without copying an attachment',async()=>{
  const f=fixture();assert.equal(f.modal.sources.length,0,'starts clean with no dummy slot');
  f.modal.addSources([{existing:f.existing}]);await f.modal.insert();
  assert.match(f.content,/> \[!figure\|center\]/);assert.match(f.content,/old.png\|640/);assert.equal(f.created.length,0);assert.equal(f.feature.modals.size,0);
});
test('local image import uses attachment destination and creates one image',async()=>{
  const f=fixture();f.modal.addSources([{local:{name:'new.png',arrayBuffer:async()=>new ArrayBuffer(4)}}]);
  await Promise.all([f.modal.insert(),f.modal.insert()]);
  assert.equal(f.created.length,1);assert.equal(f.created[0][0],'附件/new.png');assert.match(f.content,/new.png/);
});
test('changed note and cancelled modal never insert stale text or copy attachments',async()=>{
  const f=fixture();f.modal.addSources([{local:{name:'new.png',arrayBuffer:async()=>new ArrayBuffer(4)}}]);f.change();await f.modal.insert();
  assert.equal(f.created.length,0);assert.doesNotMatch(f.content,/figure/);assert.ok(f.notices.length);
  const g=fixture();g.modal.addSources([{existing:g.existing}]);g.modal.close();await g.modal.insert();assert.doesNotMatch(g.content,/figure/);
});

test('grid-2 emits two ordered image lines and removes per-image widths',()=>{
  assert.equal(format.figureMarkdown(['![[A.png|640]]','![B|320](B.png)'],'图 2 · 对比','640','grid-2'),
    '> [!figure|grid-2] 图 2 · 对比\n> ![[A.png]]\n> ![B](B.png)');
  assert.throws(()=>format.figureMarkdown(['![[A.png]]'],'对比','','grid-2'));
  assert.throws(()=>format.figureMarkdown(['![[A.png]]','![[B.png]]'],'对比','','center'));
});
test('paired insert imports both files and inserts one complete figure',async()=>{
  const f=fixture();f.modal.layout='grid-2';
  f.modal.sources=[{local:{name:'left.png',arrayBuffer:async()=>new ArrayBuffer(2)}},{local:{name:'right.png',arrayBuffer:async()=>new ArrayBuffer(2)}}];
  await f.modal.insert();
  assert.deepEqual(f.created.map(x=>x[0]),['附件/left.png','附件/right.png']);
  assert.match(f.content,/> \[!figure\|grid-2\]/);assert.ok(f.content.indexOf('left.png')<f.content.indexOf('right.png'));
  assert.equal((f.content.match(/!\[\[/g)||[]).length,2);
});
test('incomplete pair is rejected before importing anything',async()=>{
  const f=fixture();f.modal.layout='grid-2';f.modal.sources=[{local:{name:'left.png',arrayBuffer:async()=>new ArrayBuffer(2)}}];
  await f.modal.insert();assert.equal(f.created.length,0);assert.doesNotMatch(f.content,/figure/);
});
test('failure of second import leaves note intact and retry reuses first image',async()=>{
  const f=fixture();f.modal.layout='grid-2';
  f.modal.sources=[{local:{name:'left.png',arrayBuffer:async()=>new ArrayBuffer(2)}},{local:{name:'right.png',arrayBuffer:async()=>new ArrayBuffer(2)}}];
  const original=f.feature.app.vault.createBinary;let failed=false;
  f.feature.app.vault.createBinary=async(path,data)=>{
    if(path.endsWith('right.png')&&!failed){failed=true;throw Error('disk error');}
    return original(path,data);
  };
  await f.modal.insert();assert.doesNotMatch(f.content,/figure/);assert.equal(f.created.length,1);
  await f.modal.insert();assert.equal(f.created.length,2);assert.match(f.content,/grid-2/);
});

test('grid column count does not limit image count or truncate incomplete final rows',()=>{
  const refs=Array.from({length:11},(_,i)=>`![[image-${i}.png]]`);
  for(const columns of [1,2,3,4]){
    const result=format.figureMarkdown(refs,'结果比较','','grid-'+columns);
    assert.equal(result.split('\n').length,12);
    refs.forEach(ref=>assert.ok(result.includes(ref)));
  }
});
test('batch additions, moving and removal preserve the full ordered list',()=>{
  const f=fixture();
  f.modal.addSources(Array.from({length:6},(_,i)=>({reference:`![[${i}.png]]`})));
  assert.equal(f.modal.sources.length,6);assert.equal(f.modal.layout,'grid-2');
  f.modal.moveSource(5,-1);assert.equal(f.modal.sources[4].reference,'![[5.png]]');
  f.modal.removeSource(0);assert.equal(f.modal.sources.length,5);assert.equal(f.modal.sources[0].reference,'![[1.png]]');
  f.modal.moveSource(0,-1);assert.equal(f.modal.sources[0].reference,'![[1.png]]');
  f.modal.busy=true;f.modal.removeSource(0);assert.equal(f.modal.sources.length,5);
});
test('multi-image import inserts every file once in selected order',async()=>{
  const f=fixture();f.modal.layout='grid-3';
  f.modal.sources=Array.from({length:8},(_,i)=>({local:{name:`multi-${i}.png`,arrayBuffer:async()=>new ArrayBuffer(2)}}));
  await f.modal.insert();
  assert.equal(f.created.length,8);assert.match(f.content,/figure\|grid-3/);
  assert.equal((f.content.match(/!\[\[/g)||[]).length,8);
  for(let i=1;i<8;i++)assert.ok(f.content.indexOf(`multi-${i-1}.png`)<f.content.indexOf(`multi-${i}.png`));
});
test('mosaic layouts emit every image in order and need at least two',()=>{
  assert.equal(format.figureMarkdown(['![[big.png|900]]','![[a.png]]','![[b.png]]'],'图 4 · 一大两小','640','mosaic-left'),
    '> [!figure|mosaic-left] 图 4 · 一大两小\n> ![[big.png]]\n> ![[a.png]]\n> ![[b.png]]');
  assert.match(format.figureMarkdown(['![[a.png]]','![[b.png]]'],'图','','mosaic-right'),/^> \[!figure\|mosaic-right\]/);
  assert.throws(()=>format.figureMarkdown(['![[a.png]]'],'图','','mosaic-left'));
  assert.throws(()=>format.figureMarkdown(['![[a.png]]','![[b.png]]'],'图','','mosaic-up'));
});
test('modal extracts same-line and blank-line-separated images from selection and quick-convert safely wraps image-only selections',()=>{
  const f=fixture({content:'前文\n![[a.png|480]] ![[b.png|说明|200]]\n\n![图](c(1).png)\n后文',selection:'![[a.png|480]] ![[b.png|说明|200]]\n\n![图](c(1).png)',from:{line:1,ch:0},to:{line:3,ch:15}});
  assert.equal(f.modal.layout,'grid-2');
  assert.deepEqual(f.modal.sources.map(s=>s.reference),['![[a.png|480]]','![[b.png|说明|200]]','![图](c(1).png)']);
  assert.equal(f.convertSelection(f.editor),true);
  assert.equal(f.content,'前文\n\n> [!figure|grid-2]\n> ![[a.png]]\n> ![[b.png|说明]]\n> ![图](c(1).png)\n\n后文');

  // Single image quick-convert preserves explicit width and leaves unsized images auto.
  const s=fixture({content:'![[solo.png|420]]',selection:'![[solo.png|420]]',from:{line:0,ch:0},to:{line:0,ch:17}});
  assert.equal(s.convertSelection(s.editor),true);
  assert.equal(s.content,'> [!figure|center]\n> ![[solo.png|420]]\n');

  // Refuses mixed prose + image selections and selections already inside a figure callout.
  const mixed=fixture({content:'文字 ![[a.png]]',selection:'文字 ![[a.png]]',from:{line:0,ch:0},to:{line:0,ch:14}});
  assert.equal(mixed.convertSelection(mixed.editor),false);assert.equal(mixed.content,'文字 ![[a.png]]');
  const inside=fixture({content:'> [!figure|center] 图\n> ![[a.png]]',selection:'![[a.png]]',from:{line:1,ch:2},to:{line:1,ch:12}});
  assert.equal(inside.convertSelection(inside.editor),false);
});

test('round-3 figure modal preserves surrounding prose on mixed selection, rejects nested figure insertion, and avoids double-bang embeds',async()=>{
  // 1. Mixed prose + image selection inserts after the line instead of deleting user prose.
  const mixed=fixture({content:'如图：![[a.png]]，收敛很快。',selection:'如图：![[a.png]]，收敛很快。',from:{line:0,ch:0},to:{line:0,ch:19}});
  assert.equal(mixed.modal.sources.length,0);
  mixed.modal.addSources([{existing:mixed.existing}]);
  await mixed.modal.insert();
  assert.ok(mixed.content.includes('如图：![[a.png]]，收敛很快。'),'prose is preserved intact');
  assert.match(mixed.content,/> \[!figure\|center\]/);

  // 2. Inserting inside an existing figure callout is rejected cleanly.
  const nested=fixture({content:'> [!figure|center] 原图\n> ![[a.png]]',selection:'',from:{line:1,ch:4},to:{line:1,ch:4}});
  nested.modal.addSources([{existing:nested.existing}]);
  await nested.modal.insert();
  assert.equal(nested.content,'> [!figure|center] 原图\n> ![[a.png]]');
  assert.match(nested.notices.at(-1),/插图块内/);

  // 3. generateMarkdownLink already prefixed with '!' never produces '!![[...]]'.
  const bang=fixture();
  bang.feature.app.fileManager.generateMarkdownLink=file=>`![[${file.path}]]`;
  bang.modal.addSources([{existing:bang.existing}]);
  await bang.modal.insert();
  assert.doesNotMatch(bang.content,/!!\[\[/);
  assert.match(bang.content,/!\[\[附件\/old\.png\|640\]\]/);

  // Round-6: convertSelection handles invalid/oversized image dimensions (300x0, 5000) without throwing.
  const zeroH=fixture({content:'![[a.png|300x0]]',selection:'![[a.png|300x0]]',from:{line:0,ch:0},to:{line:0,ch:16}});
  assert.equal(zeroH.convertSelection(zeroH.editor),true);
  assert.equal(zeroH.content,'> [!figure|center]\n> ![[a.png|300x0]]\n');
  const huge=fixture({content:'![[a.png|5000]]',selection:'![[a.png|5000]]',from:{line:0,ch:0},to:{line:0,ch:15}});
  assert.equal(huge.convertSelection(huge.editor),true);
  assert.equal(huge.content,'> [!figure|center]\n> ![[a.png]]\n');

  // Round-7 (JS-15): FigureModal constructor validates selected image size so oversized |5000 defaults to '640' and inserts cleanly.
  const modalHuge=fixture({content:'![[a.png|5000]]',selection:'![[a.png|5000]]',from:{line:0,ch:0},to:{line:0,ch:15}});
  assert.equal(modalHuge.modal.width,'640');
  await modalHuge.modal.insert();
  assert.match(modalHuge.content,/> \[!figure\|center\] 图 1 · 测试\n> !\[\[a\.png\|640\]\]/);
});
