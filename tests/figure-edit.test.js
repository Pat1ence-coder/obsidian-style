'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const E=require('../src/features/figure-edit'),Edit=E;
const note=`正文

> [!figure|center] 图 1 · 训练损失
> ![[附件/loss.png|640]]

> [!figure|grid-2] 图 2 · 对比
> ![[a.png]]
> ![B|300](b%20c.png)
>
> ![[c.svg]]
后续段落`.split('\n');
test('finds a figure block from any line inside it and lists one image per line',()=>{
  const single=E.findBlock(note,3);
  assert.deepEqual([single.start,single.end,single.meta,single.caption],[2,3,'center',' 图 1 · 训练损失']);
  assert.deepEqual(single.images,[{line:3,at:0,width:640}]);
  const grid=E.findBlock(note,9);
  assert.deepEqual([grid.start,grid.end,grid.meta],[5,9,'grid-2']);
  assert.deepEqual(grid.images.map(i=>i.line),[6,7,9]);
  assert.equal(E.findBlock(note,0),null);assert.equal(E.findBlock(note,10),null);
  assert.equal(E.findBlock(['> [!note] 普通提示','> ![[x.png]]'],1),null);
});
test('width edits rewrite only the embed size, for wiki and Markdown images',()=>{
  const single=E.findBlock(note,2);
  assert.equal(E.setWidth(note,single,0,480)[3],'> ![[附件/loss.png|480]]');
  assert.equal(E.setWidth(note,single,0,null)[3],'> ![[附件/loss.png]]');
  const grid=E.findBlock(note,6);
  assert.equal(E.setWidth(note,grid,1,420)[7],'> ![B|420](b%20c.png)');
  assert.equal(E.setWidth(note,grid,0,200)[6],'> ![[a.png|200]]');
  assert.throws(()=>E.setWidth(note,single,0,0));assert.throws(()=>E.setWidth(note,single,3,100));
  assert.equal(note[3],'> ![[附件/loss.png|640]]','input lines are never mutated');
});
test('layout edits keep caption and fold marker; single and grid stay in their families',()=>{
  const single=E.findBlock(note,2);
  assert.equal(E.setMeta(note,single,'left')[2],'> [!figure|left] 图 1 · 训练损失');
  assert.equal(E.setMeta(['> [!figure|right]- 图 9','> ![[x.png]]'],E.findBlock(['> [!figure|right]- 图 9','> ![[x.png]]'],0),'center')[0],'> [!figure|center]- 图 9');
  const grid=E.findBlock(note,5);
  assert.equal(E.setMeta(note,grid,'grid-3')[5],'> [!figure|grid-3] 图 2 · 对比');
  assert.throws(()=>E.setMeta(note,single,'grid-2'));assert.throws(()=>E.setMeta(note,grid,'left'));assert.throws(()=>E.setMeta(note,grid,'grid-9'));
});
test('reordering moves image lines and leaves blank quoted lines in place',()=>{
  const grid=E.findBlock(note,5);
  const moved=E.moveImage(note,grid,2,0);
  assert.deepEqual(moved.slice(6,10),['> ![[c.svg]]','> ![[a.png]]','>','> ![B|300](b%20c.png)']);
  const back=E.moveImage(note,grid,0,2);
  assert.deepEqual(back.slice(6,10),['> ![B|300](b%20c.png)','> ![[c.svg]]','>','> ![[a.png]]']);
  assert.throws(()=>E.moveImage(note,grid,0,5));
});
test('caption labels follow Chinese and English academic numbering',()=>{
  assert.deepEqual(E.captionLabel('图 1 · 训练损失'),{label:'图 1',rest:' · 训练损失'});
  assert.deepEqual(E.captionLabel('表 2-3 消融结果'),{label:'表 2-3',rest:' 消融结果'});
  assert.equal(E.captionLabel('Fig. 4: curves').label,'Fig. 4');assert.equal(E.captionLabel('Table 5.1 x').label,'Table 5.1');
  assert.equal(E.captionLabel('训练损失曲线'),null);
});

function loadTools() {
  const notices=[];class TFile {constructor(path){this.path=path;}}
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/features/figure-tools.js'),'utf8'),{module:mod,require:name=>{
    if(name==='obsidian')return {Component:class{addChild(c){return c;}registerEvent(){}},Notice:class{constructor(t){notices.push(t);}},Setting:class{},TFile,setIcon(){}};
    if(name==='./figure-edit')return Edit;
    throw Error(name);
  }});
  return {...mod.exports,TFile,notices};
}
const textNode=text=>({nodeType:3,textContent:text});
function titleEl(text) {
  const children=[textNode(text)];
  return {children,get firstChild(){return children[0];},querySelector:sel=>children.find(c=>sel==='.aw-caption-label'&&c.className==='aw-caption-label')||null,
    ownerDocument:{createElement:()=>({nodeType:1})},insertBefore(node,ref){children.splice(children.indexOf(ref),0,node);}};
}
test('caption labels are split into a bold span once, and plain captions are left alone',()=>{
  const {markLabel}=loadTools();
  const t=titleEl('图 3-2 训练曲线');markLabel(t);markLabel(t);
  assert.equal(t.children.length,2);assert.equal(t.children[0].className,'aw-caption-label');
  assert.equal(t.children[0].textContent,'图 3-2');assert.equal(t.children[1].textContent,' 训练曲线');
  const plain=titleEl('训练曲线');markLabel(plain);assert.equal(plain.children.length,1);
});
test('reading-view edits find the figure where its section is now, in the file the view shows now',async()=>{
  const {FigureTools,TFile,notices}=loadTools();
  let data='前文\r\n> [!figure|center] 图 1 结果\r\n> ![[a.png]]\r\n后文',writes=0;
  const file=new TFile('改过名字.md');
  const vault={process:async(f,fn)=>{assert.equal(f,file,'the file of the view, not a path kept from rendering');const next=fn(data);if(next!==data)writes++;data=next;}};
  const figure={closest:()=>null},view={file,containerEl:{contains:el=>el===figure}};
  const tools=new FigureTools({app:{workspace:{getLeavesOfType:()=>[{view}]},vault},data:{settings:{}}});
  // Obsidian's renderer: where the section starts now, and the text the view shows.
  let start=1,shown=null;
  const ctx={getSectionInfo:()=>({text:shown??data,lineStart:start,lineEnd:start+1})};
  tools.process({querySelectorAll:sel=>sel.endsWith('-inner')?[]:[figure],matches:()=>false},ctx);
  assert.equal(await tools.edit(figure,(lines,block)=>Edit.setWidth(lines,block,0,480)),true);
  assert.equal(data,'前文\r\n> [!figure|center] 图 1 结果\r\n> ![[a.png|480]]\r\n后文','CRLF line endings survive');
  // A paragraph added above: Obsidian moves the section without running post-processors again.
  data='新段落\r\n\r\n'+data;start=3;
  assert.equal(await tools.edit(figure,(lines,block)=>Edit.setMeta(lines,block,'left')),true,notices.join());
  assert.match(data.split('\r\n')[3],/^> \[!figure\|left\] 图 1 结果$/);
  // Nothing to change: nothing written, and the caller learns so (a resize preview is undone).
  assert.equal(await tools.edit(figure,lines=>lines),false);assert.equal(writes,2);
  // The file changed and the view has not caught up yet: refused rather than guessed.
  shown=data;data=data.replace('![[a.png|480]]','![[b.png|480]]');
  assert.equal(await tools.edit(figure,(lines,block)=>Edit.setWidth(lines,block,0,300)),false);
  assert.match(notices.at(-1),/笔记内容已变化/);assert.match(data,/b\.png\|480/);
  // A figure the plugin never saw rendered.
  assert.equal(await tools.edit({closest:()=>null},lines=>lines),false);assert.match(notices.at(-1),/无法定位/);
});
test('figures in embedded notes and hover previews get no toolbar: their lines are not the host note\'s',async()=>{
  const {FigureTools,notices}=loadTools();
  const embedded={closest:sel=>sel==='.markdown-embed,.hover-popover'||sel==='.markdown-source-view'||sel.includes('markdown-preview-view')?{}:null};
  const tools=new FigureTools({app:{workspace:{getLeavesOfType:()=>[{view:{editor:{},containerEl:{contains:()=>true}}}]}},data:{settings:{figureTools:true}}});
  tools.hover({target:{closest:()=>embedded}});
  assert.equal(tools.decorated.has(embedded),false);
  assert.equal(await tools.edit(embedded,lines=>lines),false);assert.match(notices.at(-1),/无法定位/);
});
test('several images on one line: each is found by its place, and edits by number check the count',()=>{
  const lines=['> [!figure|grid-3] 图 5','> ![[a.png]] ![[b.png|200]]','> ![[c.png|300]]'];
  const block=E.findBlock(lines,0);
  assert.deepEqual(block.images,[{line:1,at:0,width:null},{line:1,at:1,width:200},{line:2,at:0,width:300}]);
  assert.equal(E.setWidth(lines,block,0,150)[1],'> ![[a.png|150]] ![[b.png|200]]','the first image, not c.png');
  assert.equal(E.setWidth(lines,block,1,null)[1],'> ![[a.png]] ![[b.png]]');
  assert.deepEqual(E.moveImage(lines,block,2,0).slice(1),['> ![[c.png|300]] ![[a.png]]','> ![[b.png|200]]'],'embeds trade places');
  assert.deepEqual(E.moveImage(lines,block,0,1).slice(1),['> ![[b.png|200]] ![[a.png]]','> ![[c.png|300]]']);
  const {numbered}=loadTools();
  const figure=n=>({querySelectorAll:()=>Array(n).fill({})});
  assert.equal(numbered(figure(3),(l,b)=>E.setWidth(l,b,2,100))(lines,block)[2],'> ![[c.png|100]]');
  assert.throws(()=>numbered(figure(2),(l,b)=>E.setWidth(l,b,0,100))(lines,block),/对不上/,'a web image the toolbar does not number');
});
test('mosaic layouts belong to the multi-image family',()=>{
  const grid=E.findBlock(note,5),single=E.findBlock(note,2);
  assert.equal(E.setMeta(note,grid,'mosaic-left')[5],'> [!figure|mosaic-left] 图 2 · 对比');
  assert.equal(E.setMeta(note,grid,'mosaic-right')[5],'> [!figure|mosaic-right] 图 2 · 对比');
  assert.throws(()=>E.setMeta(note,single,'mosaic-left'));assert.throws(()=>E.setMeta(note,grid,'mosaic-top'));
  const mosaic=E.setMeta(note,grid,'mosaic-left');
  assert.equal(E.setMeta(mosaic,E.findBlock(mosaic,6),'grid-3')[5],'> [!figure|grid-3] 图 2 · 对比');
  assert.ok(E.isGroup('mosaic-right')&&E.isGroup('grid-1')&&!E.isGroup('center'));
});
test('drag targets: the nearest slot within reach, and widths that snap to column fractions',()=>{
  const {nearestSlot,snapWidth}=loadTools();
  const slots=[{left:0,top:0,width:100,height:80},{left:120,top:0,width:100,height:80},{left:0,top:100,width:100,height:80}];
  assert.equal(nearestSlot(slots,50,40),0,'inside a slot wins');
  assert.equal(nearestSlot(slots,230,40),1,'just outside, nearest edge');
  assert.equal(nearestSlot(slots,60,95),2,'between rows, closer to the lower one');
  assert.equal(nearestSlot(slots,600,40),-1,'out of reach cancels');
  assert.deepEqual({...snapWidth(356,720)},{width:360,fraction:.5});
  assert.deepEqual({...snapWidth(715,720)},{width:720,fraction:1});
  assert.deepEqual({...snapWidth(300,720)},{width:300,fraction:null});
});
test('layouts come from one list: strict for writing, prefix-based for the rendered family',()=>{
  const F=require('../src/features/figure-format');
  for(const meta of ['left','center','right','grid-1','grid-4','mosaic-left','mosaic-right'])assert.ok(F.LAYOUT.test(meta),meta);
  assert.ok(!F.LAYOUT.test('grid-5')&&!F.GROUP.test('grid-5'));
  assert.equal(E.isGroup,F.isGroup,'figure-edit reuses the shared family test');
  assert.ok(F.isGroup('grid-5'),'an unknown grid still renders (and edits) as a group');
  const odd=['> [!figure|grid-5] 图 4','> ![[a.png]]','> ![[b.png]]'];
  assert.equal(E.setMeta(odd,E.findBlock(odd,0),'grid-2')[0],'> [!figure|grid-2] 图 4','a stray grid can be repaired');
  assert.throws(()=>E.setMeta(odd,E.findBlock(odd,0),'left'));assert.throws(()=>E.setMeta(odd,E.findBlock(odd,0),'grid-5'));
});
test('width snapping picks the closest fraction when neighbouring ones overlap',()=>{
  const {snapWidth}=loadTools();
  assert.deepEqual({...snapWidth(142,200)},{width:150,fraction:.75},'3/4 (8px away) beats 2/3 (8.7px away)');
  assert.deepEqual({...snapWidth(136,200)},{width:133,fraction:2/3});
});

// A tiny DOM for gesture tests: rects move up by doc.scrollY to mimic scrolling.
function gestureDom() {
  const listeners={};
  const doc={scrollY:0,
    addEventListener(type,fn){(listeners[type]??=[]).push(fn);},
    removeEventListener(type,fn){listeners[type]=(listeners[type]||[]).filter(f=>f!==fn);},
    fire(type,event={}){for(const fn of [...(listeners[type]||[])])fn(event);},
    count:()=>Object.values(listeners).reduce((n,l)=>n+l.length,0),
    createElement:()=>node()};
  function node(rect={left:0,top:0,width:0,height:0},classes=''){
    const set=new Set(classes.split(' ').filter(Boolean));
    const n={ownerDocument:doc,style:{},dataset:{},children:[],parent:null,hidden:false,className:classes,rect,
      classList:{add:(...c)=>c.forEach(x=>set.add(x)),remove:(...c)=>c.forEach(x=>set.delete(x)),contains:c=>set.has(c),toggle:(c,on)=>on?set.add(c):set.delete(c)},
      getBoundingClientRect:()=>({left:n.rect.left,top:n.rect.top-doc.scrollY,width:n.rect.width,height:n.rect.height}),
      appendChild(child){child.parent=n;n.children.push(child);return child;},
      remove(){if(n.parent){n.parent.children.splice(n.parent.children.indexOf(n),1);n.parent=null;}},
      querySelector:sel=>n.q?.[sel]??null,querySelectorAll:sel=>n.qa?.[sel]??[],closest:()=>null};
    return n;
  }
  doc.body=node();
  return {doc,node};
}
function resizeSetup() {
  const {FigureTools,notices}=loadTools(),{doc,node}=gestureDom();
  const tools=new FigureTools({app:{workspace:{getLeavesOfType:()=>[]},vault:{}},data:{settings:{}}});
  const figure=node({left:0,top:0,width:900,height:500}),content=node({left:0,top:0,width:900,height:460});
  const embed=node(),img=node({left:90,top:0,width:720,height:400});
  // The rendered width follows the inline width, capped at 720px unless the cap is lifted.
  img.getBoundingClientRect=()=>{const w=img.style.width?parseFloat(img.style.width):720,cap=img.style.maxWidth?Infinity:720;return {left:90,top:0,width:Math.min(w,cap),height:400};};
  figure.dataset.calloutMetadata='center';figure.q={':scope > .callout-content':content};figure.qa={'.image-embed':[embed]};embed.q={img};
  return {tools,doc,figure,embed,img,notices};
}
test('a resize whose write-back fails puts the image back and clears the size label',async()=>{
  const {tools,doc,figure,embed,img,notices}=resizeSetup();
  // Centred figure scales symmetrically (2x pointer delta): moving right edge from 810 to 675 shrinks 720 -> 450 (50%).
  tools.startResize({clientX:810},figure,embed,0);
  assert.ok(figure.classList.contains('aw-figure-resizing'));assert.equal(embed.style.width,'fit-content');
  doc.fire('pointermove',{clientX:675});
  assert.equal(img.style.width,'450px');assert.match(embed.dataset.awWidth,/450px · 50%/);
  doc.fire('pointerup');await new Promise(r=>setImmediate(r));
  assert.match(notices.at(-1),/无法定位/,'the write fails: the figure is in no Markdown view');
  assert.equal(img.style.width,'');assert.equal(embed.style.width,'');assert.equal(img.style.maxWidth,'');
  assert.equal(embed.dataset.awWidth,undefined);assert.ok(!figure.classList.contains('aw-figure-resizing'));
  assert.equal(doc.count(),0,'all gesture listeners are gone');
});
test('a resize tracks 1:1 on left, 2x symmetrically on center, -1x on right-aligned, and double-click resets width to auto',async()=>{
  const {tools,doc,figure,embed,img}=resizeSetup();
  let written=null;tools.edit=async(_f,change)=>{written=change;return true;};
  // Center: dragging right edge from 810 right to 900 (+90px -> +180px width) reaches 900px full column.
  tools.startResize({clientX:810},figure,embed,0);
  doc.fire('pointermove',{clientX:898});
  assert.equal(img.style.width,'900px');assert.match(embed.dataset.awWidth,/^900px · 整列$/);
  doc.fire('pointerup');await new Promise(r=>setImmediate(r));
  const lines=['> [!figure|center] 图 1','> ![[a.png|说明]]'];
  assert.equal(written(lines,Edit.findBlock(lines,0))[1],'> ![[a.png|说明|900]]','wikilink alias survives resize');
  assert.equal(img.style.width,'900px','after a successful write the preview stays until the note re-renders');
  assert.equal(embed.dataset.awWidth,undefined,'but the size label goes away');

  // Left-aligned: 1:1 drag (+40px -> +40px).
  figure.dataset.calloutMetadata='left';img.style.width='';
  tools.startResize({clientX:720},figure,embed,0);
  doc.fire('pointermove',{clientX:760});
  assert.equal(img.style.width,'760px');
  doc.fire('pointercancel');

  // Right-aligned: bottom-left handle drags left (-40px -> +40px).
  figure.dataset.calloutMetadata='right';img.style.width='';
  tools.startResize({clientX:180},figure,embed,0);
  doc.fire('pointermove',{clientX:140});
  assert.equal(img.style.width,'760px');
  doc.fire('pointercancel');

  // Double-tapping the resize handle resets explicit width back to auto (null), even though PointerEvent.detail is 0.
  let resetFn=null;tools.edit=async(_f,change)=>{resetFn=change;return true;};
  const handle={classList:{contains:c=>c==='aw-figure-resize'},dataset:{awIndex:'0'},closest:sel=>sel==='.image-embed'?embed:figure};
  const tap=()=>({button:0,detail:0,clientX:810,target:{closest:()=>handle},preventDefault(){},stopPropagation(){}});
  tools.pointerDown(tap());doc.fire('pointerup');
  tools.pointerDown(tap());
  const sized=['> [!figure|center] 图 1','> ![[a.png|说明|480]]'];
  assert.equal(resetFn(sized,Edit.findBlock(sized,0))[1],'> ![[a.png|说明]]');
});
test('wikilink aliases and parenthesized Markdown URLs parse and rewrite cleanly, and untitled figures hide default Figure placeholder',()=>{
  const lines=['> [!figure|grid-2]','> ![[a.png|主图|400]]','> ![子图|320](dir/shot(1).png)'];
  const block=E.findBlock(lines,0);
  assert.equal(block.images.length,2);
  assert.deepEqual(block.images.map(x=>x.width),[400,320]);
  assert.equal(E.setWidth(lines,block,0,500)[1],'> ![[a.png|主图|500]]');
  assert.equal(E.setWidth(lines,block,0,null)[1],'> ![[a.png|主图]]');
  assert.equal(E.setWidth(lines,block,1,260)[2],'> ![子图|260](dir/shot(1).png)');
  assert.equal(E.moveImage(lines,block,1,0)[1],'> ![子图|320](dir/shot(1).png)');

  const {syncCaption,syncPressed}=loadTools();
  const classes=new Set();
  const mkFig=(text,meta='center')=>({
    dataset:{calloutMetadata:meta},
    classList:{toggle:(c,on)=>on?classes.add(c):classes.delete(c)},
    querySelector:()=>text===null?null:{textContent:text,querySelector:()=>null,firstChild:null},
    querySelectorAll:()=>[{dataset:{awMeta:'left'},attrs:{},setAttribute(k,v){this.attrs[k]=v;}},{dataset:{awMeta:'right'},attrs:{},setAttribute(k,v){this.attrs[k]=v;}}],
  });
  syncCaption(mkFig('Figure'));assert.ok(classes.has('aw-figure-untitled'));
  syncCaption(mkFig('图 1 · 结果'));assert.ok(!classes.has('aw-figure-untitled'));
  const buttons=[{dataset:{awMeta:'left'},attrs:{},setAttribute(k,v){this.attrs[k]=v;}},{dataset:{awMeta:'right'},attrs:{},setAttribute(k,v){this.attrs[k]=v;}}];
  syncPressed({dataset:{calloutMetadata:'right'},querySelectorAll:()=>buttons});
  assert.equal(buttons[0].attrs['aria-pressed'],'false');assert.equal(buttons[1].attrs['aria-pressed'],'true');
});
test('a cancelled pointer or Escape abandons a drag and removes every overlay',()=>{
  const {tools,doc,figure,embed}=resizeSetup();
  tools.startResize({clientX:810},figure,embed,0);
  doc.fire('pointermove',{clientX:180});
  doc.fire('pointercancel');
  assert.equal(embed.style.width,'');assert.equal(figure.children.length,0,'snap guide removed');assert.equal(doc.count(),0);
  embed.qa={};figure.qa={'.image-embed':[embed]};embed.q.img.src='a.png';
  tools.startAlign({clientX:400,clientY:100},figure,embed);
  assert.ok(doc.body.children.length===1&&figure.children.length>0,'ghost and outlines are up');
  let stopped=false,prevented=false;
  doc.fire('keydown',{key:'Escape',preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
  assert.ok(stopped&&prevented,'Escape is consumed, not passed on to the editor');
  assert.equal(doc.body.children.length,0);assert.equal(figure.children.length,0);
  assert.ok(!figure.classList.contains('aw-figure-moving')&&!embed.classList.contains('aw-figure-dragging'));
});
test('reordering targets stay right when the page scrolls during the drag',async()=>{
  const {FigureTools}=loadTools(),{doc,node}=gestureDom();
  const tools=new FigureTools({app:{workspace:{},vault:{}},data:{settings:{}}});
  const figure=node({left:0,top:100,width:440,height:700});
  const embeds=[[0,100],[220,100],[0,400],[220,400]].map(([left,top])=>{const e=node({left,top,width:200,height:280});e.q={img:{src:'x.png'}};return e;});
  figure.qa={'.image-embed':embeds};figure.dataset.calloutMetadata='grid-2';
  let written=null;tools.edit=async(_f,change)=>{written=change;return true;};
  tools.startReorder({clientX:100,clientY:200},figure,embeds[0],0);
  doc.scrollY=300;
  // The third image (index 2) now sits at viewport y 100–380; point at it.
  doc.fire('pointermove',{clientX:100,clientY:200});
  const slot=figure.children.find(c=>c.className.includes('aw-figure-slot'));
  assert.equal(slot.hidden,false);assert.equal(slot.style.top,'300px','outline drawn over the third image, in figure coordinates');
  doc.fire('pointerup');await new Promise(r=>setImmediate(r));
  const lines=['> [!figure|grid-2] 图','> ![[a.png]]','> ![[b.png]]','> ![[c.png]]','> ![[d.png]]'];
  assert.deepEqual(written(lines,Edit.findBlock(lines,0)).slice(1),['> ![[b.png]]','> ![[c.png]]','> ![[a.png]]','> ![[d.png]]']);
});

test('Live Preview figure edits go straight to CodeMirror without scrolling to the cursor',async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const Edit=require('../src/features/figure-edit');
  const mod={exports:{}},notices=[];
  const obsidian={Component:class{},Notice:class{constructor(m){notices.push(m);}},Setting:class{},TFile:class{},setIcon(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/features/figure-tools.js'),'utf8'),{module:mod,require:n=>n==='obsidian'?obsidian:n==='./figure-edit'?Edit:null});
  // A note with the figure on lines 3-4 (0-based 2-3); the cursor sits at the top.
  let text=['# 标题','正文','> [!figure|center] 图 1','> ![[a.png|400]]','后文'].join('\n');
  const lineStarts=()=>{const s=[0];for(let i=0;i<text.length;i++)if(text[i]==='\n')s.push(i+1);return s;};
  const doc={line:n=>{const s=lineStarts(),from=s[n-1],to=(n<s.length?s[n]-1:text.length);return {number:n,from,to};},
    lineAt:pos=>{const s=lineStarts();let n=s.length;while(s[n-1]>pos)n--;return {number:n};}};
  const dispatched=[];
  const cm={state:{doc},posAtDOM:()=>lineStarts()[2],dispatch:tr=>{dispatched.push(tr);const c=tr.changes;text=text.slice(0,c.from)+c.insert+text.slice(c.to);}};
  const editor={cm,getValue:()=>text,replaceRange(){throw Error('replaceRange scrolls the cursor into view');}};
  const app={workspace:{getLeavesOfType:()=>[{view:{editor,containerEl:{contains:()=>true}}}]},vault:{getAbstractFileByPath:()=>null}};
  const tools=new mod.exports.FigureTools({app,data:{settings:{figureTools:true}}});
  const figure={closest:sel=>sel==='.markdown-source-view'?{}:null,dataset:{}};
  assert.equal(await tools.edit(figure,(lines,block)=>Edit.setMeta(lines,block,'right')),true,notices.join());
  assert.equal(dispatched.length,1);
  assert.equal(dispatched[0].scrollIntoView,undefined,'no scrolling to the cursor (it was at the top)');
  assert.equal(dispatched[0].userEvent,'set.figure','not counted as writing, and its own undo step');
  assert.equal(text,['# 标题','正文','> [!figure|right] 图 1','> ![[a.png|400]]','后文'].join('\n'),'only the figure block changed');
  assert.equal(await tools.edit(figure,(lines,block)=>Edit.setMeta(lines,block,'right')),false,'no change: nothing dispatched');
  assert.equal(dispatched.length,1);
});

test('single-clicking resize handle on an unsized wide image never jumps or writes, tall portraits lift maxHeight on drag, and mosaic/grip CSS guards stay intact',async()=>{
  const {tools,doc,figure,embed,img}=resizeSetup();
  let writes=0;tools.edit=async()=>{writes++;return true;};
  // Single click (no pointermove >= 3px): maxWidth stays untouched and nothing is written.
  tools.startResize({clientX:810},figure,embed,0);
  assert.ok(!img.style.maxWidth,'screen width cap is not lifted before actual drag');
  doc.fire('pointerup');await new Promise(r=>setImmediate(r));
  assert.equal(writes,0);assert.equal(img.style.width,'');assert.equal(img.style.maxWidth,'');

  // Actual drag on a tall portrait lifts maxHeight/objectFit during drag and cleans them on cancel.
  img.naturalWidth=400;img.naturalHeight=1200;
  tools.startResize({clientX:810},figure,embed,0);
  doc.fire('pointermove',{clientX:750});
  assert.equal(img.style.maxHeight,'none');assert.equal(img.style.objectFit,'initial');
  doc.fire('pointercancel');
  assert.equal(img.style.maxHeight,'');assert.equal(img.style.objectFit,'');

  // Window blur aborts an active drag cleanly.
  const winEvents=new Map();
  doc.defaultView={addEventListener:(t,fn)=>winEvents.set(t,fn),removeEventListener:t=>winEvents.delete(t)};
  tools.startResize({clientX:810},figure,embed,0);
  assert.ok(winEvents.has('blur'));
  winEvents.get('blur')();
  assert.equal(tools.gesture,null);assert.equal(winEvents.size,0);

  // CSS guards: grip at bottom-left (bottom-right for right-aligned), mosaic scoped to first <p>.
  const toolsCss=fs.readFileSync(path.join(__dirname,'../src/styles/figure-tools.css'),'utf8');
  assert.match(toolsCss,/\.aw-figure-grip \{\s*position:absolute;left:8px;bottom:8px;/);
  assert.match(toolsCss,/\[data-callout-metadata="right"\] \.aw-figure-grip \{left:auto;right:8px;\}/);
  const figCss=fs.readFileSync(path.join(__dirname,'../src/styles/figures.css'),'utf8');
  assert.match(figCss,/\[data-callout-metadata\^="mosaic-"\] > \.callout-content > p:first-of-type > :is\(\.image-embed,img\):first-child \{grid-column:1;grid-row:span 2;\}/);
});

test('round-2 figure guards: bracketed alt text, unload DOM cleanup, nested callout exclusion and CSS specificity',()=>{
  // 1. Markdown image embeds with nested or escaped brackets in alt text parse and resize cleanly.
  const lines=['> [!figure|center] 图 1','> ![fig [1]|300](dir/a.png)','> ![fig \\[2\\]|200](dir/b.png)'];
  const block=E.findBlock(lines,0);
  assert.equal(block.images.length,2);
  assert.deepEqual(block.images.map(x=>x.width),[300,200]);
  assert.equal(E.setWidth(lines,block,0,480)[1],'> ![fig [1]|480](dir/a.png)');
  assert.equal(E.setWidth(lines,block,1,360)[2],'> ![fig \\[2\\]|360](dir/b.png)');

  // 2. FigureTools.onunload removes injected controls and editable classes cleanly.
  const {FigureTools}=loadTools();
  let removedNodes=0,removedClasses=0;
  const fakeDoc={
    querySelectorAll(sel){
      if(sel.includes('.aw-figure-bar'))return [{remove(){removedNodes++;}},{remove(){removedNodes++;}}];
      if(sel.includes('.aw-figure-editable'))return [{classList:{remove(...cs){removedClasses+=cs.length;}}}];
      return [];
    },
  };
  const tools=new FigureTools({app:{workspace:{on(){},getLeavesOfType:()=>[]},vault:{}},data:{settings:{figureTools:true}}});
  tools.documents.set(fakeDoc,{});
  tools.onunload();
  assert.equal(removedNodes,2);
  assert.equal(removedClasses,3);
  assert.equal(tools.documents.size,0);

  // 3. Figures nested inside another callout or blockquote are not decorated on hover.
  let decorated=false;
  tools.decorate=()=>{decorated=true;};
  tools.viewOf=()=>({});
  const nestedFig={
    closest:sel=>sel.includes('.markdown-preview-view')?{}:null,
    parentElement:{closest:sel=>sel.includes('.callout')?{}:null},
  };
  tools.hover({target:{closest:()=>nestedFig}});
  assert.equal(decorated,false);

  // 4. CSS guards: resizing hides grip at (0,4,0), narrow mosaic resets span, captioned table centers.
  const toolsCss=fs.readFileSync(path.join(__dirname,'../src/styles/figure-tools.css'),'utf8');
  assert.match(toolsCss,/\.aw-figure-editable\.aw-figure-resizing \.image-embed > \.aw-figure-grip/);
  const figCss=fs.readFileSync(path.join(__dirname,'../src/styles/figures.css'),'utf8');
  assert.match(figCss,/grid-column:1 !important;grid-row:auto !important;/);
  assert.match(figCss,/\.callout\[data-callout="table"\] > \.callout-content table \{margin-block:0;margin-inline:auto;\}/);
});

test('round-4 figure guards: mixed CRLF/LF Reading View edit succeeds and preserves per-line EOLs, keyboard :focus-within reveals toolbar',async()=>{
  const {FigureTools,TFile}=loadTools();
  let disk='# 标题\r\n\n> [!figure|center] 图 1\n> ![[a.png|300]]\r\n尾行\n';
  const file=new TFile('mixed.md');
  const tools=new FigureTools({
    app:{
      workspace:{on(){},getLeavesOfType:()=>[{view:{file,containerEl:{contains:()=>true}}}]},
      vault:{async process(_f,fn){disk=fn(disk);}},
    },
    data:{settings:{figureTools:true}},
  });
  const fig={closest:()=>null};
  tools.contexts.set(fig,{getSectionInfo:()=>({lineStart:2,lineEnd:3,text:disk})});
  const ok=await tools.edit(fig,(lines,block)=>E.setMeta(lines,block,'left'));
  assert.equal(ok,true);
  assert.equal(disk,'# 标题\r\n\n> [!figure|left] 图 1\r\n> ![[a.png|300]]\r\n尾行\n');

  const toolsCss=fs.readFileSync(path.join(__dirname,'../src/styles/figure-tools.css'),'utf8');
  assert.match(toolsCss,/\.aw-figure-editable:focus-within > \.aw-figure-bar/);
  let kbMeta=null;
  const sample=['> [!figure|center]','> ![[a.png]]'];
  tools.edit=(_f,fn)=>{kbMeta=fn(sample,E.findBlock(sample,0))[0];return Promise.resolve(true);};
  tools.onClick({detail:0,preventDefault(){},stopPropagation(){},target:{closest:sel=>sel==='.aw-figure-option'?{dataset:{awMeta:'right'},getAttribute:()=>'false',closest:()=>fig}:null}});
  assert.equal(kbMeta,'> [!figure|right]');
});

test('round-5 figure guards: native ![300](a.png), spaces around x, escaped pipe \\|, WxH preservation, list figures and folded callouts',async()=>{
  const F=require('../src/features/figure-format');
  // 1. Pipe-less ![300](a.png), spaces around x, and table-escaped \| never corrupt Markdown.
  assert.equal(F.imagesIn('![300](a.png)')[0].width,300);
  assert.equal(F.imagesIn('![300x200](a.png)')[0].size,'300x200');
  assert.equal(F.replaceWidth('![300](a.png)',500),'![500](a.png)');
  assert.equal(F.replaceWidth('![300](a.png)',null),'![](a.png)');
  assert.equal(F.replaceWidth('![[a.png|300 x 200]]',500),'![[a.png|500]]');
  assert.equal(F.replaceWidth('![[a.png|300 x 200]]',null),'![[a.png]]');
  assert.equal(F.replaceWidth('![alt\\|300](a.png)',500),'![alt\\|500](a.png)');
  assert.equal(F.replaceWidth('![alt\\|300](a.png)',null),'![alt](a.png)');
  assert.equal(F.replaceWidth('![[a.png\\|300]]',null),'![[a.png]]');
  assert.equal(F.figureMarkdown('![[a.png|300x200]]','','300x200','center'),'> [!figure|center]\n> ![[a.png|300x200]]');

  // 2. List figures (- > [!figure] and indented list figure) locate & edit in Reading View.
  const listLines=['- 第一项','  > [!figure|center] 图 1','  > ![[a.png|240]]','','- > [!figure|center] 图 2','  > ![[b.png|240]]'];
  const b2=E.findBlock(listLines,4);
  assert.equal(b2?.start,4);assert.equal(b2?.prefix,'- > ');
  assert.equal(E.setMeta(listLines,b2,'left')[4],'- > [!figure|left] 图 2');
  const inRange=E.findBlocksInRange(listLines,0,5);
  assert.equal(inRange.length,2);assert.equal(inRange[0].start,1);assert.equal(inRange[1].start,4);

  const {FigureTools,TFile}=loadTools();
  let disk=listLines.join('\n')+'\n';
  const file=new TFile('list-fig.md');
  const tools=new FigureTools({
    app:{
      workspace:{on(){},getLeavesOfType:()=>[{view:{file,containerEl:{contains:()=>true}}}]},
      vault:{async process(_f,fn){disk=fn(disk);}},
    },
    data:{settings:{figureTools:true}},
  });
  const fig1={closest:()=>null},fig2={closest:()=>null};
  const sectionEl={matches:()=>false,querySelectorAll:()=>[fig1,fig2]};
  tools.contexts.set(fig1,{ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:5,text:disk})},el:sectionEl});
  tools.contexts.set(fig2,{ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:5,text:disk})},el:sectionEl});
  assert.equal(await tools.edit(fig1,(ls,blk)=>E.setMeta(ls,blk,'left')),true);
  assert.match(disk,/  > \[!figure\|left\] 图 1/);
  assert.equal(await tools.edit(fig2,(ls,blk)=>E.setMeta(ls,blk,'right')),true);
  assert.match(disk,/- > \[!figure\|right\] 图 2/);

  // 3. Folded figure callouts keep untitled collapsible header visible and hide hover bar while collapsed.
  const figCss=fs.readFileSync(path.join(__dirname,'../src/styles/figures.css'),'utf8');
  assert.match(figCss,/\.callout\[data-callout="figure"\]\.aw-figure-untitled:not\(\.is-collapsible\) > \.callout-title \{display:none;\}/);
  const toolsCss=fs.readFileSync(path.join(__dirname,'../src/styles/figure-tools.css'),'utf8');
  assert.match(toolsCss,/\.callout\[data-callout="figure"\]\.is-collapsed > \.aw-figure-bar \{display:none;\}/);
});

test('round-6 figure guards: multi-figure list at lineStart 0 edits Fig 2 without corrupting Fig 1, ignores nested figures, and preserves alt "0"',async()=>{
  const F=require('../src/features/figure-format');
  // 1. ![0](a.png) keeps alt "0" instead of treating "0" as a bare size; invalid 300x0 size is ignored.
  assert.equal(F.replaceWidth('![0](a.png)',null),'![0](a.png)');
  assert.equal(F.replaceWidth('![0](a.png)',300),'![0|300](a.png)');
  assert.equal(F.replaceWidth('![图|0](a.png)',null),'![图|0](a.png)');
  assert.deepEqual(F.imagesIn('![[a.png|300x0]]')[0],{text:'![[a.png|300x0]]',index:0,width:null,size:null});

  // 2. Editing Fig 2 in "- > [!figure] Fig 1 / - > [!figure] Fig 2" (starting at line 0) rewrites Fig 2 only,
  //    and nested figures inside another callout do not skew figOrdinal.
  const listLines=['- > [!figure|center] Fig 1','  > ![[a1.png|200]]','- > [!figure|center] Fig 2','  > ![[a2.png|200]]'];
  const {FigureTools,TFile}=loadTools();
  let disk=listLines.join('\n')+'\n';
  const file=new TFile('r6-list-fig.md');
  const tools=new FigureTools({
    app:{
      workspace:{on(){},getLeavesOfType:()=>[{view:{file,containerEl:{contains:()=>true}}}]},
      vault:{async process(_f,fn){disk=fn(disk);}},
    },
    data:{settings:{figureTools:true}},
  });
  const fig1={closest:()=>null,parentElement:{closest:()=>null}};
  const nested={closest:()=>null,parentElement:{closest:sel=>sel.includes('.callout')?{}:null}};
  const fig2={closest:()=>null,parentElement:{closest:()=>null}};
  const sectionEl={matches:()=>false,querySelectorAll:()=>[fig1,nested,fig2]};
  tools.contexts.set(fig1,{ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:3,text:disk})},el:sectionEl});
  tools.contexts.set(fig2,{ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:3,text:disk})},el:sectionEl});
  assert.equal(await tools.edit(fig2,(ls,blk)=>E.setMeta(ls,blk,'left')),true);
  assert.match(disk,/^- > \[!figure\|center\] Fig 1/m,'Fig 1 stays center');
  assert.match(disk,/^- > \[!figure\|left\] Fig 2/m,'Fig 2 becomes left');
});

test('round-7 figure guards: adjacent non-figure callout boundary, commented/code embeds, list-indented code fences, and diagram mid-sentence code',()=>{
  // 1. JS-1a: findBlock stops at adjacent > [!note] instead of swallowing its images.
  const adjacent=[
    '> [!figure|center] 图 1',
    '> ![[real.png|400]]',
    '> [!note] 普通提示',
    '> ![[note-img.png|200]]',
  ];
  const b1=E.findBlock(adjacent,0);
  assert.equal(b1.end,1);
  assert.deepEqual(b1.images,[{line:1,at:0,width:400}]);
  assert.equal(E.findBlock(adjacent,3),null,'lines inside adjacent [!note] never resolve to preceding figure');

  // 2. JS-1b: commented (%% / <!--) and inline-code embeds inside a figure are ignored when indexing, resizing, and reordering.
  const commented=[
    '> [!figure|grid-2] 图 2',
    '> %% ![[draft.png|100]] %% ![[live1.png|200]]',
    '> `![[code.png]]` <!-- ![[html.png]] --> ![[live2.png|300]]',
    '> %%',
    '> ![[multi-draft.png]]',
    '> %%',
  ];
  const b2=E.findBlock(commented,0);
  assert.deepEqual(b2.images,[{line:1,at:0,width:200},{line:2,at:0,width:300}]);
  assert.equal(E.setWidth(commented,b2,0,480)[1],'> %% ![[draft.png|100]] %% ![[live1.png|480]]');
  assert.equal(E.setWidth(commented,b2,1,360)[2],'> `![[code.png]]` <!-- ![[html.png]] --> ![[live2.png|360]]');
  const shared=[
    '> [!figure|grid-2] 同行混合',
    '> %% ![[draft.png]] %% ![[a.png|200]] ![[b.png|300]]',
  ];
  const bShared=E.findBlock(shared,0);
  assert.deepEqual(bShared.images,[{line:1,at:0,width:200},{line:1,at:1,width:300}]);
  assert.equal(E.moveImage(shared,bShared,0,1)[1],'> %% ![[draft.png]] %% ![[b.png|300]] ![[a.png|200]]');

  // 3. JS-8: list-indented code fences (- ```md / 1. ```md) never leak example figures into findBlocksInRange.
  const fencedList=[
    '- ```md',
    '  > [!figure|center] 示例',
    '  > ![[example.png]]',
    '  ```',
    '- > [!figure|center] 真图',
    '  > ![[real.png|320]]',
  ];
  const found=E.findBlocksInRange(fencedList,0,fencedList.length-1);
  assert.equal(found.length,1);
  assert.equal(found[0].start,4);
  assert.equal(found[0].caption,' 真图');

  // 4. CSS-1: markDiagramInlineCode marks mid-sentence <code> with aw-diagram-inline-code while keeping trailing badge codes unmarked.
  const {markDiagramInlineCode}=loadTools();
  const mkCode=nextSibling=>{
    const set=new Set();
    return {tagName:'CODE',nextSibling,classList:{toggle:(c,on)=>on?set.add(c):set.delete(c),has:c=>set.has(c)}};
  };
  const midCode=mkCode({nodeType:3,textContent:' to bundle CSS.'});
  const tailCode=mkCode(null);
  const beforeUlCode=mkCode({nodeType:3,textContent:'\n',nextSibling:{nodeType:1,tagName:'UL'}});
  const diagram={querySelectorAll:()=>[midCode,tailCode,beforeUlCode]};
  markDiagramInlineCode({querySelectorAll:()=>[diagram],matches:()=>false});
  assert.equal(midCode.classList.has('aw-diagram-inline-code'),true);
  assert.equal(tailCode.classList.has('aw-diagram-inline-code'),false);
  assert.equal(beforeUlCode.classList.has('aw-diagram-inline-code'),false);
});

test('round-8 figure guards: escaped comments, comment-safe moveImage, commented findBlocksInRange, list-fenced figures, fenced sibling callouts and escaped image embeds',()=>{
  // JS-2: escaped \%% and \<!-- never open comments to EOF inside figure callouts.
  const escFig=[
    '> [!figure|grid-2] 转义注释',
    '> Use \\%% literal ![[a.png|200]]',
    '> Use \\<!-- literal ![[b.png|300]]',
  ];
  const bEsc=E.findBlock(escFig,0);
  assert.deepEqual(bEsc.images.map(x=>[x.line,x.width]),[[1,200],[2,300]]);

  // JS-3: moveImage swaps only embed substrings so multi-line comment delimiters stay intact.
  const commentedMove=[
    '> [!figure|grid-2] 跨行注释安全移动',
    '> ![[a.png]] %% hide old',
    '> ![[old.png]]',
    '> end %% ![[b.png]]',
  ];
  const bMove=E.findBlock(commentedMove,0);
  assert.deepEqual(bMove.images.map(x=>x.line),[1,3]);
  const swapped=E.moveImage(commentedMove,bMove,0,1);
  assert.deepEqual(swapped.slice(1),[
    '> ![[b.png]] %% hide old',
    '> ![[old.png]]',
    '> end %% ![[a.png]]',
  ]);
  assert.deepEqual(E.findBlock(swapped,0).images.map(x=>x.line),[1,3]);

  // JS-8: findBlocksInRange skips figure callouts inside %%...%% and <!--...--> comments.
  const commentedRange=[
    '- %%',
    '  > [!figure|center] 注释图',
    '  > ![[hidden.png]]',
    '  %%',
    '- <!--',
    '  > [!figure|center] HTML注释图',
    '  > ![[hidden2.png]]',
    '  -->',
    '- > [!figure|center] 有效图',
    '  > ![[live.png|400]]',
  ];
  const rFound=E.findBlocksInRange(commentedRange,0,commentedRange.length-1);
  assert.equal(rFound.length,1);
  assert.equal(rFound[0].start,8);

  // JS-9: scanBlockLines respects list-indented code fences inside figure callouts.
  const listFenceFig=[
    '> [!figure|center] 列表围栏',
    '> - ```md',
    '>   ![[fake.png]]',
    '>   ```',
    '> ![[real.png|360]]',
  ];
  const bListFence=E.findBlock(listFenceFig,0);
  assert.deepEqual(bListFence.images,[{line:4,at:0,width:360}]);

  // JS-12: list-blockquote fence (- > ```md) hides example figures in findBlocksInRange.
  const listQuoteFence=[
    '- > ```md',
    '  > [!figure|center] 引用围栏示例',
    '  > ![[fake.png]]',
    '  > ```',
    '- > [!figure|center] 真图',
    '  > ![[real.png]]',
  ];
  const lqFound=E.findBlocksInRange(listQuoteFence,0,listQuoteFence.length-1);
  assert.equal(lqFound.length,1);
  assert.equal(lqFound[0].start,4);

  // JS-13: findBlock ignores sibling callout headers inside fenced code blocks, and imagesIn skips escaped \![[...]].
  const fencedCallout=[
    '> [!figure|grid-2] 含示例块',
    '> ![[top.png|200]]',
    '> ```md',
    '> [!note] 示例标题',
    '> ```',
    '> ![[bottom.png|300]]',
  ];
  const bFromTop=E.findBlock(fencedCallout,0);
  const bFromBottom=E.findBlock(fencedCallout,5);
  assert.equal(bFromTop.end,5);
  assert.deepEqual(bFromTop.images.map(x=>[x.line,x.width]),[[1,200],[5,300]]);
  assert.deepEqual(bFromBottom.images.map(x=>[x.line,x.width]),[[1,200],[5,300]]);
  assert.deepEqual(E.imagesIn('\\![[a1.png]] ![[a2.png|120]] \\![alt](b1.png) ![ok](b2.png)').map(x=>x.text),['![[a2.png|120]]','![ok](b2.png)']);
  assert.deepEqual(E.imagesIn('\\\\![[even.png]]').map(x=>x.text),['![[even.png]]']);
});
