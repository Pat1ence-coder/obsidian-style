'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const A=require('../src/features/annotation-format');
const root=path.resolve(__dirname,'..');

test('annotation syntax: {note} or {note|options} right after the highlight; defaults are right-below, blue, double line',()=>{
  const p=t=>{const r=A.parseAnnotation(t);return r&&{note:r.note,dir:r.dir,color:r.color,custom:r.custom,line:r.line,highlight:r.highlight,rest:r.rest};};
  assert.deepEqual(p('{标注下}，然后继续'),{note:'标注下',dir:'se',color:'blue',custom:null,line:'double',highlight:true,rest:'，然后继续'});
  assert.deepEqual(p('{ 空格会去掉 }'),{note:'空格会去掉',dir:'se',color:'blue',custom:null,line:'double',highlight:true,rest:''});
  assert.deepEqual(p('{这是标注|左下}'),{note:'这是标注',dir:'sw',color:'blue',custom:null,line:'double',highlight:true,rest:''});
  assert.deepEqual(p('{冗长代码|右下 橙 虚线}x'),{note:'冗长代码',dir:'se',color:'orange',custom:null,line:'dashed',highlight:true,rest:'x'});
  assert.deepEqual(p('{饱和区|↗ #D0428A 无高亮}'),{note:'饱和区',dir:'ne',color:'custom',custom:'#d0428a',line:'double',highlight:false,rest:''});
  assert.equal(p('{看这里|虚线 红色}').line,'dashed');assert.equal(p('{看这里|虚线 红色}').color,'red');
  assert.equal(p('{平滑连线|实线}').line,'solid');
  assert.equal(p('{波动提醒|波浪 橙}').line,'wavy');
  assert.equal(p('{重点圈注|螺旋 紫}').line,'spiral');
  assert.equal(p('{旧写法|内联}').note,'旧写法|内联','the inline line style is gone: 内联 is just text now');
  assert.equal(p('{旧写法|右}').note,'旧写法|右','inline right position is gone: 右 is just text now');
  assert.equal(p('{旧写法|左}').note,'旧写法|左','inline left position is gone: 左 is just text now');
  assert.equal(p('{旧写法|→}').note,'旧写法|→');
  assert.deepEqual(A.DIRECTIONS.map(d=>d.id),['nw','n','ne','sw','s','se']);
  // A "|" followed by words that aren't all options belongs to the note.
  assert.equal(p('{a|b}').note,'a|b');assert.equal(p('{输入|输出 下}').note,'输入|输出 下');
  for(const text of [' {有空格}','{}','{  }','{|右下}','{跨\n行}','{'+'长'.repeat(81)+'}','{'+'长'.repeat(81)+'|下}','(括号)'])assert.equal(A.parseAnnotation(text),null,text);
  assert.equal(A.parseAnnotation('{'+'长'.repeat(80)+'|左上 紫}').note.length,80,'options do not count toward the 80 characters');
  const src='前文 ==vertex shader=={标注下} 中间 ==只是高亮== 和 ==b=={二|上 绿}';
  const found=A.findAnnotations(src,100);
  assert.deepEqual(found.map(a=>[a.note,a.dir,a.color]),[['标注下','se','blue'],['二','n','green']]);
  for(const a of found){
    assert.equal(src.slice(a.from-100,a.to-100),src.slice(a.from-100).match(/^\{[^}]*\}/)[0]);
    assert.equal(src.slice(a.markFrom-100,a.markFrom-98),'==');assert.equal(src.slice(a.targetTo-100,a.from-100),'==');
  }
  assert.equal(src.slice(found[0].targetFrom-100,found[0].targetTo-100),'vertex shader');
});
test('annotation braces are written with defaults left out, and read back the same',()=>{
  const f=A.formatAnnotation;
  assert.equal(f({note:'标注'}),'{标注}');
  assert.equal(f({note:' 这是标注 ',dir:'sw'}),'{这是标注|左下}');
  assert.equal(f({note:'冗长代码',color:'orange',line:'dashed'}),'{冗长代码|橙 虚线}');
  assert.equal(f({note:'饱和区',dir:'ne',color:'custom',custom:'#D0428A',highlight:false}),'{饱和区|右上 #d0428a 无高亮}');
  assert.equal(f({note:'换{行}\n了'}),'{换 行 了}','braces and line breaks never leak into the note');
  assert.equal(f({note:'输入|红'}),'{输入|红|右下}','a note that looks like options gets the default position spelled out');
  for(const spec of [{note:'输入|红'},{note:'输入|螺旋'},{note:'a|b',dir:'n'},{note:'看',color:'rainbow',line:'dashed'},{note:'实',line:'solid'},{note:'浪',line:'wavy'},{note:'圈',line:'spiral'},{note:'x',color:'custom',custom:'#abc'}]){
    const back=A.parseAnnotation(f(spec));
    for(const k of Object.keys(spec))assert.equal(back[k],spec[k],`${k} of ${JSON.stringify(spec)}`);
  }
  assert.throws(()=>f({note:'  '}),/请填写/);
});

// A small DOM: enough for the annotation renderer (elements, SVG, classes, style, text).
function fakeDocument(){
  const make=tag=>{
    const n={tag,children:[],parentNode:null,className:'',attrs:{},dataset:{},textContent:'',props:{},
      style:{setProperty(k,v){n.props[k]=v;}},
      classList:{add(c){if(!n.className.split(' ').includes(c))n.className=(n.className+' '+c).trim();},contains:c=>n.className.split(' ').includes(c)},
      appendChild(c){c.parentNode=n;n.children.push(c);return c;},
      insertBefore(c,ref){c.parentNode=n;n.children.splice(ref?n.children.indexOf(ref):n.children.length,0,c);return c;},
      setAttribute(k,v){n.attrs[k]=v;if(k==='class')n.className=v;},
      get nextSibling(){const s=n.parentNode?.children;return s?s[s.indexOf(n)+1]??null:null;},
      querySelectorAll(sel){const out=[];const walk=x=>{for(const c of x.children||[]){if(c.tag===sel)out.push(c);walk(c);}};walk(n);return out;}};
    return n;
  };
  return {createElement:make,createElementNS:(_ns,tag)=>make(tag),createTextNode:text=>({nodeType:3,textContent:text,parentNode:null})};
}
const text=(node)=>node.nodeType===3?node.textContent:(node.children||[]).map(text).join('')||node.textContent||'';
function loadModule(file,extra={}){
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'src/features',file),'utf8'),{module:mod,require:name=>{
    if(name in extra)return extra[name];
    if(name==='./annotation-format')return A;
    if(name==='./annotation-center')return loadModule('annotation-center.js',extra);
    if(name==='../core')return require('../src/core');
    throw Error(name);
  },requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,setTimeout,clearTimeout});
  return mod.exports;
}
const obsidianStub={Component:class{registerEvent(){}},ItemView:class{},Modal:class{},Notice:class{},Setting:class{},setIcon(){}};
function readingView(source){
  const {Annotations}=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const doc=fakeDocument(),p=doc.createElement('p');
  // "<mark>target</mark>{...}rest" for each "==target=={...}"; other text stays text.
  for(const part of source.split(/(==[^=]+==)/).filter(Boolean)){
    if(/^==.+==$/.test(part)){const m=doc.createElement('mark');m.appendChild(doc.createTextNode(part.slice(2,-2)));m.textContent=part.slice(2,-2);p.appendChild(m);}
    else p.appendChild(doc.createTextNode(part));
  }
  const el={ownerDocument:doc,querySelectorAll:sel=>p.querySelectorAll(sel)};
  new Annotations({app:{workspace:{on(){}}}}).process(el);
  return p;
}
test('reading view: an annotation tints its target and pins the note outside the line',()=>{
  const p=readingView('前文 ==decryption method=={标注}。中间 ==只是高亮== 后文');
  const [mark,plain]=p.querySelectorAll('mark');
  assert.match(mark.className,/aw-annot-target aw-annot-c-blue aw-annot-holds aw-annot-keep/,'a short target is kept on one line');
  const note=mark.children.at(-1);
  assert.equal(note.textContent,'\u2060','a word joiner glues the note to the target\'s last character');
  assert.match(note.className,/aw-annot aw-annot-se aw-annot-double aw-annot-c-blue aw-annot-pinned/);
  assert.deepEqual(note.children.map(c=>c.className),['aw-annot-room','aw-annot-pin']);
  const pin=note.children[1];
  assert.equal(pin.children[0].attrs.class,'aw-annot-arrow');
  const doubleStrokes=pin.children[0].children.filter(c=>c.attrs.class==='aw-annot-line');
  assert.equal(doubleStrokes.length,2,'double curved leader');assert.match(doubleStrokes[0].attrs.d,/Q/,'organic curve');
  assert.equal(pin.children[1].textContent,'标注');assert.equal(note.attrs.title,'标注：标注');
  assert.equal(text(p),'前文 decryption method标注。中间 只是高亮 后文','the braces are gone, the rest of the text stays');
  assert.equal(plain.className,'','a plain highlight is left alone');
  const dashed=readingView('==a=={下方|下 虚线}后'),plainBg=readingView('前==b=={上方|上 无高亮}');
  const [da]=dashed.querySelectorAll('mark'),[pb]=plainBg.querySelectorAll('mark');
  assert.match(da.children.at(-1).className,/aw-annot-s aw-annot-dashed aw-annot-c-blue aw-annot-pinned/);
  assert.equal(da.children.at(-1).children[1].children[0].children.filter(c=>c.attrs.class==='aw-annot-line').length,1,'dashed leader');
  const spiral=readingView('==s=={圈注|螺旋}').querySelectorAll('mark')[0].children.at(-1);
  assert.match(spiral.className,/aw-annot-spiral/);
  assert.match(spiral.children[1].children[0].children.find(c=>c.attrs.class==='aw-annot-line').attrs.d,/C.*C.*C/,'spiral loop cubic segments');
  const wrapped=readingView('==m=={当批注文字超过十几个字时会自动折成多行并预留空间}');
  assert.match(wrapped.querySelectorAll('mark')[0].children.at(-1).className,/aw-annot-l[2-6]/,'multi-line note reserves extra vertical room');
  assert.match(pb.className,/aw-annot-plain aw-annot-holds aw-annot-keep/);
  const long=readingView('==这是一个超过二十四个字的很长的标注目标用来检查换行时的退化=={长}');
  assert.doesNotMatch(long.querySelectorAll('mark')[0].className,/aw-annot-keep/,'a long target may wrap, so it never overflows the line');
  const custom=readingView('==d=={粉|#d0428a}');const [cm]=custom.querySelectorAll('mark');
  assert.equal(cm.props['--aw-annot-color'],'#d0428a');assert.equal(cm.children.at(-1).props['--aw-annot-color'],'#d0428a');
});
test('Live Preview: every annotation is one pinned widget, target with the note inside; the source shows while the cursor is on it',()=>{
  const made=[];
  const Decoration={none:'none',set:(list,sort)=>({list,sort}),
    mark:spec=>({range:(from,to)=>({kind:'mark',spec,from,to})}),
    replace:spec=>({range:(from,to)=>({kind:'replace',spec,from,to})}),
    widget:spec=>({range:at=>({kind:'widget',spec,from:at,to:at})})};
  // Obsidian's syntax tree: tokens named by their classes joined with _; here one inline code span.
  let code=null;
  const tree={resolveInner:pos=>({type:{name:code&&code[0]<=pos&&pos<code[1]?'formatting_formatting-code_inline-code':'Document'}})};
  const {Annotations}=loadModule('annotations.js',{obsidian:{...obsidianStub,editorLivePreviewField:null},
    '@codemirror/view':{Decoration,WidgetType:class{},ViewPlugin:{fromClass:(cls,spec)=>{made.push({cls,spec});return 'plugin';}}},
    '@codemirror/language':{syntaxTree:()=>tree}});
  const plugin={registerMarkdownPostProcessor(){},registerEditorExtension(){},app:{workspace:{on(){}}}};
  const a=new Annotations(plugin);a.registerEvent=()=>{};a.onload();
  const source='x ==ab=={标注} y ==cd=={上方|上} ==ef=={粉|#d0428a 下}';
  const view=sel=>({state:{doc:{lineAt:()=>({from:0,to:source.length})},sliceDoc:(f,t)=>source.slice(f,t),selection:{ranges:[{from:sel,to:sel}]},field:()=>true},visibleRanges:[{from:0,to:source.length}]});
  const {list,sort}=new made[0].cls(view(0)).decorations;
  assert.equal(sort,true);
  const at=s=>source.indexOf(s);
  // Every annotation is one replacement from the opening == to the closing brace, drawing the target and its note.
  assert.deepEqual(Array.from(list,d=>[d.kind,d.from,d.to]),[
    ['replace',at('==ab'),at('{标注}')+4],
    ['replace',at('==cd'),at('{上方|上}')+6],
    ['replace',at('==ef'),at('{粉|#d0428a 下}')+13],
  ]);
  const pinned=list[0].spec.widget;assert.equal(pinned.target,'ab');assert.equal(pinned.spec.dir,'se');
  // The widget is the target span (the classes that place the note) with the note inside it.
  const doc=fakeDocument(),drawn=pinned.toDOM({dom:{ownerDocument:doc}});
  assert.match(drawn.className,/aw-annot-target .*aw-annot-holds aw-annot-keep/);assert.equal(drawn.children[0].textContent,'ab','the target words come first');
  assert.equal(drawn.children.at(-1).className.split(' ')[0],'aw-annot','the note is inside the target');
  assert.ok(pinned.eq({target:'ab',spec:{...pinned.spec}}));assert.ok(!pinned.eq({target:'abc',spec:{...pinned.spec}}),'a changed target redraws');
  const customDrawn=list[2].spec.widget.toDOM({dom:{ownerDocument:doc}});
  assert.equal(customDrawn.props['--aw-annot-color'],'#d0428a');
  const editing=new made[0].cls(view(at('ab')+1)).decorations.list;
  assert.equal(editing[0].kind,'mark');assert.equal(editing[0].spec.class,'aw-annot-source');assert.equal(editing[0].from,at('{标注}'));
  // Written inside inline code (or a code block, math, a comment): left as source, as in reading view.
  code=[at('==ab')-1,at('{标注}')+5];
  const kept=new made[0].cls(view(0)).decorations.list;
  assert.ok(kept.every(d=>d.from>=code[1]),'nothing drawn inside the code span');
  assert.equal(kept.length,list.length-1,'the annotations outside it are still drawn');
});
test('right-click: add an annotation to selected text, edit or remove the one under the cursor',()=>{
  const {Annotations}=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const a=new Annotations({app:{workspace:{on(){}}},data:{settings:{}}});
  let line='Keys can never be reused here.',sel={from:9,to:24},cursor={line:0,ch:0};
  const editor={getSelection:()=>line.slice(sel.from,sel.to),getLine:()=>line,
    getCursor:which=>sel.from===sel.to?cursor:{line:0,ch:which==='to'?sel.to:sel.from},
    replaceSelection(t){line=line.slice(0,sel.from)+t+line.slice(sel.to);},replaceRange(t,f,to){line=line.slice(0,f.ch)+t+line.slice(to.ch);}};
  const items=()=>{const out=[];a.menu({addItem(fn){const item={setTitle(t){this.title=t;return this;},setIcon(){return this;},onClick(f){this.run=f;return this;}};fn(item);out.push(item);}},editor);return out;};
  let opened=null;a.openModal=(spec,labels,submit)=>{opened={spec,labels};submit({...spec,note:'这是标注',dir:'sw'});};
  sel={from:9,to:25};// "never be reused " — the trailing space stays outside the highlight
  const add=items();assert.deepEqual(add.map(i=>i.title),['添加标注']);
  add[0].run();
  assert.equal(line,'Keys can ==never be reused=={这是标注|左下} here.');
  assert.equal(opened.labels.title,'添加标注');
  // A selection inside the annotation (macOS selects the word under a right-click) edits it
  // instead of nesting a second one: ====reused=={…}=={…}.
  sel={from:line.indexOf('reused'),to:line.indexOf('reused')+6};
  assert.deepEqual(items().map(i=>i.title),['编辑标注','删除标注']);
  sel={from:0,to:line.indexOf('==')};
  assert.deepEqual(items().map(i=>i.title),['添加标注'],'a selection that only touches it adds');
  sel={from:0,to:0};cursor={line:0,ch:line.indexOf('reused')};
  const menu=items();assert.deepEqual(menu.map(i=>i.title),['编辑标注','删除标注']);
  a.openModal=(spec,labels,submit)=>{opened={spec,labels};submit({...spec,note:'别再用',color:'red'});};
  menu[0].run();
  assert.equal(opened.spec.note,'这是标注');assert.equal(opened.spec.dir,'sw');
  assert.equal(line,'Keys can ==never be reused=={别再用|左下 红} here.');
  items()[1].run();
  assert.equal(line,'Keys can ==never be reused== here.','removing keeps the highlight, drops the note');
  cursor={line:0,ch:2};assert.deepEqual(items(),[],'nothing to offer away from an annotation');
});
test('scroll ruler maps scroll position to a fraction and back, and idles on short notes',()=>{
  const {progressOf,topFor}=loadModule('scroll-ruler.js',{obsidian:{Component:class{},MarkdownView:class{}}});
  assert.equal(progressOf(0,2000,800),0);assert.equal(progressOf(600,2000,800),.5);assert.equal(progressOf(1200,2000,800),1);
  assert.equal(progressOf(5000,2000,800),1);assert.equal(progressOf(0,802,800),null);
  assert.equal(topFor(.5,2000,800),600);assert.equal(topFor(-1,2000,800),0);assert.equal(topFor(2,2000,800),1200);assert.equal(topFor(.5,500,800),0);
});
test('ruler headings: the one being read is the last tick at or above the dot; clashing labels give way by level',()=>{
  const {currentHeading,layoutHeadings}=loadModule('scroll-ruler.js',{obsidian:{Component:class{},MarkdownView:class{}}});
  assert.equal(currentHeading([.1,.4,.8],0),-1,'above the first heading');
  assert.equal(currentHeading([0,.4,.8],0),0);assert.equal(currentHeading([.1,.4,.8],.4),1);assert.equal(currentHeading([.1,.4,.8],1),2);
  const items=[{index:0,level:2,top:0},{index:1,level:2,top:100},{index:2,level:1,top:108},{index:3,level:3,top:200},{index:4,level:2,top:210}];
  assert.deepEqual(Array.from(layoutHeadings(items,16)),[0,2,4],'h1 beats h2, h2 beats h3');
  assert.deepEqual(Array.from(layoutHeadings(items,16,3)),[0,2,3],'the heading being read always stays');
  assert.deepEqual(Array.from(layoutHeadings([{index:0,level:2,top:0},{index:1,level:2,top:10}],16)),[0],'equal levels: the earlier one');
  assert.deepEqual(Array.from(layoutHeadings([],16)),[]);
});
// A note view with a ruler: Live Preview (CodeMirror) or reading view, a text column and a ruler.
function rulerFixture({mode='source',headings,sections,settings={},column={right:700,pad:20}}={}){
  const listeners=[];
  const make=tag=>{
    const n={tag,children:[],parentNode:null,className:'',dataset:{},title:'',textContent:'',hidden:false,rect:null,
      style:{props:{},setProperty(k,v){this.props[k]=v;}},
      classList:{add(){},remove(){},toggle(c,on){n[c]=on;}},
      get isConnected(){return !!n.parentNode;},
      get firstChild(){return n.children[0];},
      appendChild(c){c.parentNode=n;n.children.push(c);return c;},
      setAttribute(){},
      remove(){if(n.parentNode)n.parentNode.children.splice(n.parentNode.children.indexOf(n),1);n.parentNode=null;},
      addEventListener(type,fn){listeners.push({node:n,type,fn});},
      getBoundingClientRect(){return n.rect||{top:0,left:0,right:0,height:0};},
      querySelector(sel){return n.query?.(sel)??null;}};
    n.ownerDocument=doc;return n;
  };
  const doc={createElement:make,defaultView:{getComputedStyle:el=>({paddingRight:String(el.pad||0)})}};
  // The note scrolls 2000px through a 500px window, scrolled to 1000 (two thirds of the way).
  const scroller=make('div');Object.assign(scroller,{scrollTop:1000,scrollHeight:2000,clientHeight:500,rect:{top:50}});
  const sizer=make('div');sizer.rect={right:column.right,top:50-1000+30};sizer.pad=column.pad;
  scroller.query=sel=>/sizer/.test(sel)?sizer:null;
  const host=make('div');host.query=()=>scroller;
  // CodeMirror: line n (1-based) starts at 10(n-1) and sits 20px per line below the document top.
  const cm={documentTop:50-1000,state:{doc:{lines:100,line:n=>({from:(n-1)*10})}},lineBlockAt:pos=>({top:pos*2})};
  const view={file:{path:'note.md'},contentEl:host,getMode:()=>mode,editor:{cm,lineCount:()=>100},
    previewMode:{renderer:{sections}}};
  const H=(heading,level,line)=>({heading,level,position:{start:{line}}});
  const list=headings??[H('Intro',1,0),H('Too deep',5,5),H('XOR',2,40),H('Close',2,41),H('',2,60),H('End',2,90)];
  class Component{addChild(c){return c;}removeChild(){}registerEvent(){}registerDomEvent(){}}
  const {ScrollRuler}=loadModule('scroll-ruler.js',{obsidian:{Component,MarkdownView:class{}}});
  const ruler=new ScrollRuler({app:{metadataCache:{getFileCache:()=>({headings:list})}},data:{settings:{scrollRuler:true,...settings}}});
  ruler.attach(view);
  const entry=ruler.entries.get(view);entry.el.rect={top:66,left:900,height:400};
  const marks=()=>entry.heads.children.map(m=>({text:m.firstChild.textContent,cls:m.className,top:m.style.top,line:m.dataset.line}));
  const hmarks=()=>entry.hmarksBox.children.map(m=>({title:m.title,cls:m.className,top:m.style.top,line:m.dataset.line}));
  return {ruler,view,entry,scroller,sizer,marks,hmarks,listeners};
}
test('ruler headings sit at their place in the note, the one being read darker; clicking one moves the dot onto it',()=>{
  const f=rulerFixture();f.ruler.update(f.view);
  // Headings at lines 0, 40, 41, 90 are 0, 800, 820, 1800px down a 2000px note. XOR and Close are
  // 8px apart on a 400px ruler, so only Close (the one being read, at 0.67) keeps its label.
  assert.deepEqual(f.marks(),[
    {text:'Intro',cls:'aw-ruler-head is-level-1',top:'0.00%',line:'0'},
    {text:'Close',cls:'aw-ruler-head is-level-2 is-current',top:'41.00%',line:'41'},
    {text:'End',cls:'aw-ruler-head is-level-2',top:'90.00%',line:'90'}]);
  assert.equal(f.entry.heads.style.props['--aw-heads-width'],'196px','the margin is 220px from text to ruler');
  assert.equal(f.entry.el['is-on-heading'],false);assert.equal(f.entry.el['is-compact'],false,'wide margin: the names sit in it');
  // Clicking End moves the dot onto its tick (0.9 of the 1500px scroll range).
  const down=f.listeners.find(l=>l.node===f.entry.heads.children[2]&&l.type==='pointerdown');
  let stopped=false;down.fn({button:0,preventDefault(){},stopPropagation(){stopped=true;}});
  assert.equal(f.scroller.scrollTop,1350);assert.ok(stopped,'the ruler does not also start a drag');
  // Scrolled on: labels are reused, End is the one being read, and the dot's number gives way on it.
  f.view.editor.cm.documentTop=50-1350;f.ruler.update(f.view);
  assert.deepEqual(f.marks().map(m=>m.cls.includes('is-current')?m.text:null).filter(Boolean),['End']);
  assert.equal(f.entry.heads.children.length,3);assert.equal(f.entry.el['is-on-heading'],true,'0.90 sits on End: its number gives way');
  // A narrow margin: heading text collapses until hover, while independent rail marks stay mounted for every heading.
  f.sizer.rect.right=820;f.ruler.update(f.view);
  assert.equal(f.entry.el['is-compact'],true);assert.equal(f.entry.el['has-headings'],true);assert.equal(f.marks().length,3);
  assert.equal(f.entry.heads.style.props['--aw-heads-width'],'220px');
  assert.deepEqual(f.hmarks(),[
    {title:'Intro',cls:'aw-ruler-hmark is-level-1 is-passed',top:'0.00%',line:'0'},
    {title:'XOR',cls:'aw-ruler-hmark is-level-2 is-passed',top:'40.00%',line:'40'},
    {title:'Close',cls:'aw-ruler-hmark is-level-2 is-passed',top:'41.00%',line:'41'},
    {title:'End',cls:'aw-ruler-hmark is-level-2 is-current',top:'90.00%',line:'90'},
  ],'all headings get independent rail marks sized by level even when compact or dense');
  const markClick=f.listeners.find(l=>l.node===f.entry.hmarksBox.children[1]&&l.type==='pointerdown');
  markClick.fn({button:0,preventDefault(){},stopPropagation(){}});
  assert.equal(f.scroller.scrollTop,600,'clicking an independent heading tick jumps to that heading');
});
test('ruler heading depth defaults to H1–H4 and can be configured up to H1–H6; narrow margins keep heading ticks visible',()=>{
  const H=(heading,level,line)=>({heading,level,position:{start:{line}}});
  const deep=[H('分布式',1,0),H('DDP',2,15),H('通讯量分析',3,30),H('DP',4,45),H('Zero',4,60),H('实现细节',5,75),H('附录',6,90)];
  const def=rulerFixture({headings:deep});def.ruler.update(def.view);
  assert.deepEqual(def.hmarks().map(m=>m.title),['分布式','DDP','通讯量分析','DP','Zero'],'default depth 4 includes H4');
  assert.equal(def.hmarks()[3].cls,'aw-ruler-hmark is-level-4 is-passed');
  const all=rulerFixture({headings:deep,settings:{rulerHeadingLevels:6}});all.ruler.update(all.view);
  assert.deepEqual(all.hmarks().map(m=>m.title),['分布式','DDP','通讯量分析','DP','Zero','实现细节','附录'],'depth 6 matches full outline');
  const shallow=rulerFixture({headings:deep,settings:{rulerHeadingLevels:2}});shallow.ruler.update(shallow.view);
  assert.deepEqual(shallow.hmarks().map(m=>m.title),['分布式','DDP']);
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(plugin,/\.aw-ruler-hmarks \{/);
  assert.match(plugin,/\.aw-ruler-hmark\.is-current,/);
  assert.match(plugin,/\.aw-ruler\.has-headings \.aw-ruler-tick\.is-major \{width: 5px;/,'uniform quiet ticks when real headings exist');
  assert.doesNotMatch(plugin,/\.is-compact\s+\.aw-ruler-hmarks/,'narrow margin never hides rail heading marks');
});
test('ruler headings can be turned off, and follow the reading view or the line count when there is no editor',()=>{
  const off=rulerFixture({settings:{rulerHeadings:false}});off.ruler.update(off.view);
  assert.deepEqual(off.marks(),[]);assert.equal(off.entry.el['is-compact'],false);
  // Reading view: Obsidian's sections (heights; positions as start/end {line,col,offset}, as in
  // 1.15.1), from the top of the sizer (30px into the note). The page header (title, 20px) and
  // footer are sections too, both at line 0.
  const at=(a,b)=>({start:{line:a,col:0,offset:0},end:{line:b,col:0,offset:0}});
  const header={...at(0,0),height:20},footer={...at(0,0),height:300};
  const sections=[header,{...at(0,0),height:50},{...at(1,39),height:900},{...at(40,40),height:40},{...at(41,41),height:40},{...at(42,100),height:900},footer];
  const read=rulerFixture({mode:'preview',sections});
  read.view.previewMode.renderer.header=header;read.view.previewMode.renderer.footer=footer;
  const hs=read.ruler.headings(read.view);
  assert.deepEqual(hs.map(h=>h.text),['Intro','XOR','Close','End'],'levels 1–3 with a name');
  assert.deepEqual(Array.from(read.ruler.fractions(read.view,read.scroller,hs)),[50/2000,1000/2000,1040/2000,1080/2000]);
  // A section on screen corrects the estimate.
  sections[3].el={isConnected:true,offsetParent:{},getBoundingClientRect:()=>({top:50-1000+990})};
  assert.deepEqual(Array.from(read.ruler.fractions(read.view,read.scroller,hs)),[50/2000,990/2000,1030/2000,1070/2000]);
  // No sections and no CodeMirror: the share of lines above.
  const plain=rulerFixture({mode:'preview'});
  assert.deepEqual(Array.from(plain.ruler.fractions(plain.view,plain.scroller,hs)),[0,.4,.41,.9]);
});
test('the document look is screen-only and every token it sets has a dark twin',()=>{
  const glass=fs.readFileSync(path.join(root,'src/styles/glass.css'),'utf8');
  const outside=glass.replace(/@media screen[^{]*\{[\s\S]*?\n\}/g,'').replace(/@supports[^{]*\{\s*@media screen \{[\s\S]*?\n  \}\n\}/g,'').replace(/\/\*[\s\S]*?\*\//g,'');
  assert.doesNotMatch(outside,/body:is\(\.theme-light,\.theme-dark\)[^{]*\{/,'no rule outside @media screen');
  assert.doesNotMatch(glass,/aw-style-/,'no style class: this is the only look');
  const block=sel=>{const m=new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' \\{([^}]*)\\}').exec(glass);assert.ok(m,sel);return m[1].match(/--aw-[\w-]+(?=:)/g).sort();};
  assert.deepEqual(block('body.theme-dark:not(.theme-light)'),block('body:is(.theme-light,.theme-dark)'));
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  assert.doesNotMatch(snippet,/--ds-wallpaper-sky|backdrop-filter: blur\(40px\)/,'the glass style is opaque: no sky, no see-through note');
  assert.ok(snippet.indexOf('Source: src/styles/glass.css')<snippet.indexOf('Source: src/styles/print.css'),'print rules load last');
  assert.match(snippet,/\.callout\[data-callout="diagram"\]\[data-callout-metadata="rows"\]/);
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.doesNotMatch(plugin,/--aw-sky/);
  assert.match(plugin,/@media print \{\s*\.aw-ruler,\.aw-decor \{display: none !important;\}/);
  assert.match(plugin,/body:is\(\.theme-light,\.theme-dark\) \.aw-ruler \{\s*display: block;/,'the ruler shows without any style class');
});
test('annotation styles ship with the plugin: six pinned positions, print kept, nothing left in the theme snippet',()=>{
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8'),snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  for(const d of ['se','s','sw','ne','n','nw'])assert.match(plugin,new RegExp(`\\.aw-annot-${d} \\.aw-annot-pin \\{`),d);
  assert.match(plugin,/\.aw-annot-room \{display: inline-block;width: 0;height: 0;vertical-align: var\(--aw-annot-room\);\}/,'pinned notes make room from the baseline instead of covering the next line');
  for(const [d,v] of [['se','-3.45em'],['s','-4.1em'],['ne','4.3em'],['n','4.9em']])assert.match(plugin,new RegExp(`\\.aw-annot-${d} \\{--aw-annot-room: ${v.replace('.','\\.')};\\}`),d);
  assert.doesNotMatch(plugin,/\.aw-annot-flow/,'inline flow positions are removed');
  assert.match(plugin,/\.aw-annot-compass-center \{grid-column: 1 \/ -1;/);
  for(const c of ['blue','neutral','amber','orange','green','red','purple','rainbow'])assert.match(plugin,new RegExp(`\\.aw-annot-c-${c} \\{--aw-annot-color:`),c);
  const print=plugin.slice(plugin.lastIndexOf('@media print'));
  assert.doesNotMatch(print,/(?:\.aw-annot(?![\w-])|\.aw-annot-(?:text|arrow|target|pin|room))[^{]*\{[^}]*display:\s*none/,'annotations print as they look (only screen margin connectors hide)');
  assert.doesNotMatch(snippet,/\.aw-annot/,'the theme snippet no longer styles annotations');
  assert.match(snippet,/--ds-tone-amber: 154,68,8;/);assert.match(snippet,/--ds-tone-amber: 226,163,54;/);
});

test('pinned notes stay with their target when lines wrap: short targets are kept whole, the room is glued to the last character',()=>{
  const F=require(path.join(__dirname,'../src/features/annotation-format.js'));
  const pin=F.parseAnnotation('{n|左下}');
  assert.equal(F.KEEP,24);
  assert.ok(F.targetClasses(pin,'x'.repeat(24)).includes('aw-annot-keep'));
  assert.ok(!F.targetClasses(pin,'x'.repeat(25)).includes('aw-annot-keep'));
  assert.ok(F.targetClasses(pin,'饱和区').includes('aw-annot-keep'),'counted in characters, not bytes');
  assert.ok(!F.targetClasses(pin).includes('aw-annot-keep'),'no target text, no promise');
  assert.equal(F.noteTree(pin).text,'\u2060');
  const css=fs.readFileSync(path.join(__dirname,'../dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(css,/\.aw-annot-target\.aw-annot-keep \{white-space: nowrap;\}/);
});
test('diagram cards: Chinese breaks between words, and four cards go two by two rather than three and one',()=>{
  const blocks=fs.readFileSync(path.join(root,'src/styles/blocks.css'),'utf8');
  const card=/\.callout\[data-callout="diagram"\] > \.callout-content > ul > li \{([^}]*)\}/.exec(blocks)[1];
  assert.match(card,/word-break: keep-all;/,'no "记 / 录" split inside a word');
  assert.match(card,/overflow-wrap: anywhere;/,'a run too long for the card still wraps');
  assert.match(blocks,/\.callout\[data-callout="diagram"\] > \.callout-content \{container-type: inline-size;\}/);
  const q=/@container \(min-width: 280px\) and \(max-width: (\d+)px\) \{\s*([^{]+)\{flex-basis: 40%;\}/.exec(blocks);
  assert.ok(q,'two-by-two query');
  // Below this width four 130px cards with 18px gaps no longer fit in one row.
  assert.equal(Number(q[1]),4*130+3*18-1);
  assert.match(q[2],/:not\(\[data-callout-metadata="rows"\]\)/,'rows layout untouched');
  assert.match(q[2],/ul:has\(> li:nth-child\(4\):last-child\) > li/,'only exactly four cards');
});
test('the ruler schedules its frames in its own window, so a popout keeps updating',()=>{
  const f=rulerFixture(),calls=[];
  f.entry.win.requestAnimationFrame=fn=>{calls.push('frame');return 7;};
  f.entry.win.cancelAnimationFrame=id=>calls.push(id);
  f.ruler.schedule(f.view);f.ruler.schedule(f.view);
  assert.deepEqual(calls,['frame'],'one frame at a time, from the ruler\'s window');
  f.ruler.detach(f.view);assert.deepEqual(calls,['frame',7],'cancelled in the same window');
});

test('ruler cleans Markdown, links, comments and annotations from headings while keeping inline code',()=>{
  const {cleanHeading}=loadModule('scroll-ruler.js',{obsidian:{Component:class{},MarkdownView:class{}}});
  assert.equal(cleanHeading('1. 函数 `calc_loss(x_i)` 与 **==饱和区=={防梯度消失|右上}**'),'1. 函数 calc_loss(x_i) 与 饱和区');
  assert.equal(cleanHeading('参见 [[研究/Attention#前向|Attention 推导]] 与 [论文](https://ex.com/a(1)) %%TODO%%'),'参见 Attention 推导 与 论文');
  assert.equal(cleanHeading('***粗斜*** ~~旧版~~ __强调__ _变量_ ==高亮=={ann note="原版语法"}'),'粗斜 旧版 强调 变量 高亮');
  assert.equal(cleanHeading('%%只有注释%%'),'');
  const f=rulerFixture({headings:[
    {heading:'1. **加粗** 与 `a_b`',level:1,position:{start:{line:0}}},
    {heading:'%%隐藏%%',level:2,position:{start:{line:20}}},
    {heading:'2. ==温度系数=={可学习|右下}',level:2,position:{start:{line:50}}},
  ]});
  f.ruler.update(f.view);
  assert.deepEqual(f.marks().map(m=>m.text),['1. 加粗 与 a_b','2. 温度系数']);
});

test('ruler remembers measured Reading view sections across virtualization, exposes dense headings in a panel, cleans up cancelled drags, and anchors reading memory',()=>{
  const {waveOffset,resolveResume,makeMemory}=loadModule('scroll-ruler.js',{obsidian:{Component:class{},MarkdownView:class{}}});
  assert.ok(waveOffset(0)>waveOffset(20)&&waveOffset(20)>0);assert.equal(waveOffset(200),0);
  // Semantic reading memory shifts with its heading when lines are added above it.
  const hs=[{text:'Intro',level:1,line:0},{text:'Softmax',level:2,line:40}],fs1=[0.05,0.40],fs2=[0.05,0.52];
  const saved=makeMemory(0.45,hs,fs1,1,1000);
  assert.deepEqual({...saved},{p:0.45,line:40,text:'Softmax',hp:0.4,at:1000});
  assert.equal(makeMemory(0.01,hs,fs1,0),null);assert.equal(makeMemory(0.99,hs,fs1,1),null);
  assert.ok(Math.abs(resolveResume(saved,hs,fs2)-0.57)<1e-6,'follows moved heading');
  // Dense outline: XOR (line 40) and Close (line 41) clash on the margin, yet all 4 appear in the hover panel.
  const f=rulerFixture();
  let savedMem=null;
  f.ruler.plugin.data.reading={'note.md':{p:0.25,line:0,text:'Intro',hp:0,at:1}};
  f.ruler.plugin.saveReading=(p,m)=>{savedMem=[p,m];};
  f.ruler.update(f.view);
  assert.equal(f.entry.el['is-dense'],true);
  assert.deepEqual(f.entry.panel.children.map(i=>i.textContent),['Intro','XOR','Close','End']);
  assert.equal(f.entry.resume.hidden,false);assert.equal(f.entry.resume.style.top,'25.00%');
  assert.equal(savedMem[0],'note.md');assert.equal(savedMem[1].text,'Close');
  // Clicking the resume diamond jumps back to 25% of the 1500px scroll range (375px).
  const resumeClick=f.listeners.find(l=>l.node===f.entry.resume&&l.type==='pointerdown');
  resumeClick.fn({button:0,preventDefault(){},stopPropagation(){}});
  assert.equal(f.scroller.scrollTop,375);
  // Dragging cleans up on pointercancel so is-dragging never sticks.
  const docEvents=new Map();
  f.entry.el.ownerDocument.addEventListener=(t,fn)=>docEvents.set(t,fn);
  f.entry.el.ownerDocument.removeEventListener=t=>docEvents.delete(t);
  let draggedCls=false;
  f.entry.el.classList.add=c=>{if(c==='is-dragging')draggedCls=true;};
  f.entry.el.classList.remove=c=>{if(c==='is-dragging')draggedCls=false;};
  f.ruler.drag(f.view,{button:0,clientY:266,preventDefault(){}});
  assert.equal(draggedCls,true);assert.ok(docEvents.has('pointercancel'));
  docEvents.get('pointercancel')();
  assert.equal(draggedCls,false);assert.equal(docEvents.size,0);
  // Virtualized Reading view: once section 3 is measured at 990px, scrolling it off-screen keeps 990px.
  const at=(a,b)=>({start:{line:a,col:0,offset:0},end:{line:b,col:0,offset:0}});
  const header={...at(0,0),height:20},footer={...at(0,0),height:300};
  const sections=[header,{...at(0,0),height:50},{...at(1,39),height:900},{...at(40,40),height:40},{...at(41,41),height:40},{...at(42,100),height:900},footer];
  const r=rulerFixture({mode:'preview',sections});
  r.view.previewMode.renderer.header=header;r.view.previewMode.renderer.footer=footer;
  const rhs=r.ruler.headings(r.view);
  sections[3].el={isConnected:true,offsetParent:{},getBoundingClientRect:()=>({top:50-1000+990})};
  assert.equal(r.ruler.fractions(r.view,r.scroller,rhs)[1],990/2000);
  sections[3].el=null; // Virtualized out of DOM after scrolling further down.
  assert.equal(r.ruler.fractions(r.view,r.scroller,rhs)[1],990/2000,'remembered anchor prevents jump-back');
});

test('annotation summary, section rewrite, style memory, recall toggle and edge anti-clipping work without touching code blocks',async()=>{
  // 1. Markdown summary & verbatim skipping (YAML, fenced code, inline code, $$ math, %% comment)
  const doc=[
    '---',
    'note: "==front=={忽略}"',
    '---',
    '正文前 `==code=={行内忽略}` 与 %%==comment=={注释忽略}%% 和 ==目标一=={第一条|右上 橙 螺旋}。',
    '```md',
    '==fenced=={代码块忽略}',
    '```',
    '$$',
    '==math=={公式忽略}',
    '$$',
    '第二段 ==目标一=={重复目标第一处|下} 与 ==目标一=={第一条|右上 橙 螺旋}。',
  ].join('\n');
  const items=A.collectNoteAnnotations(doc);
  assert.deepEqual(items.map(i=>[i.target,i.note,i.line,i.lineIndex]),[
    ['目标一','第一条','spiral',3],
    ['目标一','重复目标第一处','double',10],
    ['目标一','第一条','spiral',10],
  ]);
  const summary=A.formatAnnotationSummary('Attention 笔记',items);
  assert.match(summary,/## 标注汇总：Attention 笔记/);
  assert.match(summary,/1\. \*\*目标一\*\*（右上）：第一条 \*\(第 4 行\)\*/);
  assert.equal(A.formatAnnotationSummary('空笔记',[]),'## 标注汇总：空笔记\n\n（暂无标注）');

  // 2. Reading-view section rewrite updates only the matching ordinal and preserves CRLF & code spans
  const section='前文 `==目标一=={第一条|右上 橙 螺旋}` 真一 ==目标一=={第一条|右上 橙 螺旋}\r\n真二 ==目标一=={第一条|右上 橙 螺旋}';
  const spec=A.parseAnnotation('{第一条|右上 橙 螺旋}');
  const edited=A.replaceSectionAnnotation(section,'目标一',spec,1,'{改后第二处|波浪}');
  assert.equal(edited,'前文 `==目标一=={第一条|右上 橙 螺旋}` 真一 ==目标一=={第一条|右上 橙 螺旋}\r\n真二 ==目标一=={改后第二处|波浪}');
  const deleted=A.replaceSectionAnnotation(edited,'目标一',A.parseAnnotation('{改后第二处|波浪}'),0,'');
  assert.equal(deleted,'前文 `==目标一=={第一条|右上 橙 螺旋}` 真一 ==目标一=={第一条|右上 橙 螺旋}\r\n真二 ==目标一==');
  assert.throws(()=>A.replaceSectionAnnotation(section,'不存在',spec,0,'{x}'),/已变化/);

  // 3. Consecutive add() remembers the user's last style; Reading-view edit & recall toggle work cleanly
  const notices=[];
  const {Annotations,clampNotes}=loadModule('annotations.js',{
    obsidian:{...obsidianStub,Notice:class{constructor(m){notices.push(m);}}},
    '@codemirror/view':{},'@codemirror/language':{},
  });
  let applied=0;
  const a=new Annotations({app:{workspace:{on(){}},vault:{}},data:{settings:{}},applyAppearanceEverywhere(){applied++;}});
  let line='alpha beta',sel={from:0,to:5};
  const editor={getSelection:()=>line.slice(sel.from,sel.to),replaceSelection(t){line=line.slice(sel.from)+t;}};
  const seenSpecs=[];
  a.openModal=(s,_l,submit)=>{seenSpecs.push({...s});submit({...s,note:'首条',dir:'nw',color:'purple',line:'wavy',highlight:false});};
  a.add(editor);
  a.openModal=(s)=>{seenSpecs.push({...s});};
  line='beta';sel={from:0,to:4};a.add(editor);
  assert.equal(seenSpecs[0].dir,'se');
  assert.deepEqual({dir:seenSpecs[1].dir,color:seenSpecs[1].color,line:seenSpecs[1].line,highlight:seenSpecs[1].highlight},
    {dir:'nw',color:'purple',line:'wavy',highlight:false},'second add reuses last chosen style');
  assert.equal(a.toggleRecall(),true);assert.equal(a.recall,true);assert.equal(applied,1);
  assert.equal(a.toggleRecall(),false);assert.equal(a.recall,false);assert.equal(applied,2);
  // annotationAt on row 5 preserves spec.line ('spiral') instead of clobbering it with row number
  const row5Editor={getCursor:()=>({line:5,ch:4}),getLine:()=>'==x=={圈|螺旋}'};
  const at5=a.annotationAt(row5Editor);
  assert.equal(at5.row,5);assert.equal(at5.line,'spiral');

  // 4. Edge anti-clipping nudges row-start left-leaning and row-end right-leaning notes inside bounds
  const mkText=(left,right)=>{
    const el={dataset:{},props:{},style:{setProperty(k,v){el.props[k]=v;},removeProperty(k){delete el.props[k];}},
      getBoundingClientRect:()=>{const d=parseFloat(el.dataset.awNudge||'0')||0;return {left:left+d,right:right+d,width:right-left};}};
    return el;
  };
  const leftClip=mkText(80,150),okMid=mkText(200,260),rightClip=mkText(470,540);
  const container={
    getBoundingClientRect:()=>({left:100,right:500,width:400}),
    querySelectorAll:()=>[leftClip,okMid,rightClip],
  };
  clampNotes(container);
  assert.equal(leftClip.props['--aw-annot-nudge'],'28px','nudged right to 100 + 8 = 108');
  assert.equal(okMid.props['--aw-annot-nudge'],undefined,'in-bounds note untouched');
  assert.equal(rightClip.props['--aw-annot-nudge'],'-48px','nudged left to 500 - 8 = 492');
  // Widening the container clears the nudge cleanly
  container.getBoundingClientRect=()=>({left:0,right:700,width:700});
  clampNotes(container);
  assert.equal(leftClip.props['--aw-annot-nudge'],undefined);
  assert.equal(rightClip.props['--aw-annot-nudge'],undefined);

  // 5. Reading-view post-processor with ctx handles HTMLCollection-like children and rewrites file via vault.process
  const rdoc=fakeDocument(),p=rdoc.createElement('p'),m=rdoc.createElement('mark');
  m.appendChild(rdoc.createTextNode('目标'));m.textContent='目标';p.appendChild(m);p.appendChild(rdoc.createTextNode('{原注|波浪}。'));
  let fileContent='标题\n\n前文 ==目标=={原注|波浪}。';
  const file={path:'n.md',extension:'md'};
  const ra=new Annotations({
    app:{
      workspace:{on(){},getLeavesOfType:()=>[{view:{file,containerEl:{contains:()=>true}}}]},
      vault:{async process(_f,fn){fileContent=fn(fileContent);}},
    },
    data:{settings:{}},
  });
  const ctx={getSectionInfo:()=>({lineStart:2,lineEnd:2,text:fileContent})};
  ra.process({ownerDocument:rdoc,querySelectorAll:sel=>p.querySelectorAll(sel)},ctx);
  const noteNodeEl=m.children.at(-1),pinText=noteNodeEl.children[1].children[1];
  assert.equal(pinText.attrs.tabindex,'0');assert.equal(pinText.attrs.role,'button');
  ra.openModal=(s,labels,submit)=>{assert.equal(s.line,'wavy');assert.equal(typeof labels.onRemove,'function');submit({...s,note:'新注',line:'spiral'});};
  ra.editReading(noteNodeEl);
  await new Promise(r=>setImmediate(r));
  assert.equal(fileContent,'标题\n\n前文 ==目标=={新注|螺旋}。');
});

test('typography auto-spacing, orphan prevention, static sidebars with narrow-drag guardrails and annotation print pagination',()=>{
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  // 1. CJK typography: text-autospace & text-wrap: pretty; code/math reset spacing.
  assert.match(snippet,/text-autospace:\s*normal;/);
  assert.match(snippet,/text-spacing-trim:\s*trim-start;/);
  assert.match(snippet,/code,pre,kbd,mjx-container,\.math,\.cm-math,\.cm-inline-code,\.HyperMD-codeblock,\.cm-hmd-frontmatter\)\s*\{\s*text-autospace:\s*no-autospace;\s*text-spacing-trim:\s*space-all;/);
  assert.match(snippet,/body:not\(\.is-ios\) \.markdown-rendered :is\(p,li,blockquote,td,\.callout-content\):not\(\.no-cjk \*\) \{text-wrap: pretty;\}/,'header cells keep nowrap, so they are not in the pretty list');
  // 2. Static ribbon & sidebars: narrow-drag min-width guardrails stay; no edge-hover popout or layout push; zero backdrop blur or will-change.
  assert.match(snippet,/body:not\(\.is-mobile\) \.workspace-split\.mod-sidedock:not\(\.is-sidedock-collapsed\) \{\s*min-width: 204px;/);
  assert.match(snippet,/body\.mod-macos\.is-hidden-frameless:not\(\.is-fullscreen\):not\(\.is-mobile\):not\(\.show-ribbon\) \.workspace-split\.mod-sidedock\.mod-left-split:not\(\.is-sidedock-collapsed\) \{\s*min-width: 248px;/);
  assert.doesNotMatch(snippet,/is-sidedock-collapsed\[style\*="display"\]|aw-sidebar-hover-off|aw-ribbon-hide-off|--aw-peek-/);
  assert.doesNotMatch(snippet,/backdrop-filter:\s*blur|will-change:\s+(?!auto\b)/);
  assert.doesNotMatch(plugin,/backdrop-filter:\s*blur|will-change:\s+(?!auto\b)/);
  // 3. Annotation print pagination & margin fallback, plus right-margin coordination with scroll ruler.
  const printBlock=plugin.slice(plugin.lastIndexOf('@media print'));
  assert.match(printBlock,/:is\(p,li,blockquote,td,th,\.callout-content\):has\(\.aw-annot\),[\s\S]*?break-inside: avoid;page-break-inside: avoid;/);
  assert.match(printBlock,/\.aw-annot-margin-connector \{display: none !important;\}/);
  assert.match(plugin,/\.aw-has-right-margin-annot \.aw-ruler \.aw-ruler-heads \{visibility: hidden;opacity: 0;/);
});

test('adjacent annotation navigation, quick annotate, cross-vault index, rewrite and margin layout math',async()=>{
  // 1. Adjacent navigation (next / prev with wrap-around) & visible viewport matching.
  const src='首行\n甲 ==第一=={注一} 乙 ==第二=={注二|红}\n末行 ==第三=={注三|绿}';
  const items=A.collectNoteAnnotations(src);
  assert.equal(items.length,3);
  assert.equal(A.findAdjacentAnnotation(items,0,0,'next').target,'第一');
  assert.equal(A.findAdjacentAnnotation(items,1,items[0].markFrom,'next').target,'第二');
  assert.equal(A.findAdjacentAnnotation(items,2,items[2].markFrom,'next').target,'第一','wraps forward');
  assert.equal(A.findAdjacentAnnotation(items,0,0,'prev').target,'第三','wraps backward');
  assert.equal(A.findAdjacentAnnotation(items,2,items[2].markFrom,'prev').target,'第二');
  assert.equal(A.findClosestVisibleIndex([{top:-80,bottom:-20},{top:60,bottom:90},{top:180,bottom:210},{top:420,bottom:460}],0,400),2,'closest to viewport center 200');
  assert.equal(A.findClosestVisibleIndex([{top:500,bottom:540}],0,400),-1);

  // 2. Full-note annotation rewrite (used by Annotation Center hover edit / toggle-highlight / delete).
  const toggled=A.replaceNoteAnnotation(src,items[1],A.formatAnnotation({...items[1],highlight:false}));
  assert.equal(toggled,'首行\n甲 ==第一=={注一} 乙 ==第二=={注二|红 无高亮}\n末行 ==第三=={注三|绿}');
  const removed=A.replaceNoteAnnotation(toggled,items[0],'');
  assert.equal(removed,'首行\n甲 ==第一== 乙 ==第二=={注二|红 无高亮}\n末行 ==第三=={注三|绿}');

  // 3. Cross-vault annotation index: batch rebuild, incremental update/rename/delete, revision race & filtering.
  const {VaultAnnotationIndex,filterAnnotationEntries}=loadModule('annotation-center.js',{obsidian:obsidianStub});
  const contents=new Map([
    ['a/note1.md','测试 ==梯度消失=={用残差缓解|红}'],
    ['b/note2.md','这里 ==注意力=={缩放点积|绿}\n与 ==归一=={LayerNorm|#d0428a}'],
  ]);
  const index=new VaultAnnotationIndex(async f=>contents.get(f.path)||'');
  await index.rebuild([...contents.keys()].map(p=>({path:p,basename:p.split('/').pop().replace(/\.md$/,'')})));
  assert.equal(index.entries().length,3);
  assert.equal(filterAnnotationEntries(index.entries(),'残差','all').length,1);
  assert.equal(filterAnnotationEntries(index.entries(),'','green').length,1);
  assert.equal(filterAnnotationEntries(index.entries(),'','custom').length,1);
  assert.equal(filterAnnotationEntries(index.entries(),'note2 LayerNorm','all').length,1);
  index.rename('a/note1.md',{path:'c/renamed.md',basename:'renamed'});
  assert.deepEqual(Array.from(index.entries(),e=>e.file.path),['b/note2.md','b/note2.md','c/renamed.md']);
  index.remove('b/note2.md');
  assert.equal(index.entries().length,1);
  // Stale async read must not overwrite a newer update.
  let releaseOld;
  const slowIndex=new VaultAnnotationIndex(()=>new Promise(r=>{releaseOld=r;}));
  const f1={path:'race.md',basename:'race'};
  const pOld=slowIndex.update(f1);
  await slowIndex.update(f1,'新 ==A=={最新}');
  releaseOld('旧 ==A=={过时}');
  await pOld;
  assert.equal(slowIndex.entries()[0].item.note,'最新');

  // 4. Quick annotate: reuses last style, aborts if doc changed while modal was open.
  const {Annotations}=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const a=new Annotations({app:{workspace:{on(){}},vault:{}},data:{settings:{}}});
  a.rememberStyle({dir:'ne',color:'orange',line:'wavy',highlight:true});
  let docText='前置 目标词 后置';
  const ed={
    getValue:()=>docText,
    getSelection:()=>'目标词',
    getLine:()=>docText,
    getCursor:which=>({line:0,ch:which==='to'?6:3}),
    replaceRange(t,f,to){docText=docText.slice(0,f.ch)+t+docText.slice(to.ch);},
  };
  let quickSub=null;
  a.openQuickModal=(target,spec,submit)=>{assert.equal(target,'目标词');assert.equal(spec.color,'orange');quickSub=submit;};
  a.quickAdd(ed);
  assert.notEqual(quickSub({...a.lastStyle,note:'一眼要点'}),false);
  assert.equal(docText,'前置 ==目标词=={一眼要点|右上 橙 波浪} 后置');
  // Editing existing annotation via quickAdd when document changed underneath returns false.
  ed.getCursor=()=>({line:0,ch:7});
  a.openQuickModal=(_t,_s,submit)=>{quickSub=submit;};
  a.quickAdd(ed);
  docText='外部已修改';
  assert.equal(quickSub({note:'不会覆盖'}),false);
  assert.equal(docText,'外部已修改');

  // 5. Margin layout math: smart mid-line stays inline, edges go to margins, collision stacking, 5 connector paths.
  const sizer={left:200,width:800};
  assert.equal(A.chooseMarginSide('se','smart',{left:true,right:true},{left:0,right:0},{left:220,width:60},sizer),'left');
  assert.equal(A.chooseMarginSide('se','smart',{left:true,right:true},{left:0,right:0},{left:860,width:80},sizer),'right');
  assert.equal(A.chooseMarginSide('se','smart',{left:true,right:true},{left:0,right:0},{left:560,width:60},sizer),null,'middle stays inline so connectors never cross body text');
  assert.equal(A.chooseMarginSide('se','inline',{left:true,right:true},{left:0,right:0},{left:220,width:60},sizer),null);
  assert.equal(A.chooseMarginSide('se','left',{left:true,right:true},{left:0,right:0},{left:860,width:80},sizer),'left');
  assert.equal(A.chooseMarginSide('se','right',{left:false,right:true},{left:0,right:0},{left:220,width:60},sizer),'right');
  const stacked=A.distributeMarginNotes([
    {id:1,desiredY:100,height:40},
    {id:2,desiredY:110,height:40},
    {id:3,desiredY:120,height:40},
  ],600,12,8);
  assert.ok(stacked[1].y>=stacked[0].y+40+12,'no overlap between note 1 and 2');
  assert.ok(stacked[2].y>=stacked[1].y+40+12,'no overlap between note 2 and 3');
  for(const style of ['double','dashed','solid','wavy','spiral']){
    const c=A.buildMarginConnector('right',style,{x:160,y:40},{x:10,y:10});
    assert.ok(c.lines.length>=1&&c.head.startsWith('M'),style);
    if(style==='double')assert.equal(c.lines.length,2);
  }
});

test('regression guards: reading memory survives top reopen, formatted & shifted annotation rewrites, multiline add guard, inset margin routing and caret viewport recovery',async()=>{
  // 1. Reopening a note at top (progress 0) must NOT wipe saved reading memory; scrolling away then back to top clears it.
  const f=rulerFixture();
  f.scroller.scrollTop=0;
  let savedCalls=[];
  f.ruler.plugin.data.reading={'note.md':{p:0.55,line:40,text:'XOR',hp:0.4,at:1}};
  f.ruler.plugin.saveReading=(p,m)=>{savedCalls.push([p,m]);};
  f.ruler.update(f.view);
  assert.equal(f.entry.resume.hidden,false);
  assert.equal(savedCalls.length,0,'opening at top does not schedule a null overwrite');
  f.scroller.scrollTop=750; // progress = 0.50 -> hasScrolledAway = true
  f.ruler.update(f.view);
  assert.equal(savedCalls.length,1);assert.ok(savedCalls[0][1]&&savedCalls[0][1].p>0.4);
  f.scroller.scrollTop=0; // deliberately scrolled back to top
  f.ruler.update(f.view);
  assert.equal(savedCalls.length,2);assert.equal(savedCalls[1][1],null);

  // 2. Formatted target matching (bold, inline code, wikilink alias) works in Reading-view section rewrites.
  assert.equal(A.plainTarget('**粗体**与`code`和[[路径|别名]]'),'粗体与code和别名');
  const fmtSec='正文 ==**重要概念**=={原注|红} 后文';
  const fmtEdited=A.replaceSectionAnnotation(fmtSec,'重要概念',A.parseAnnotation('{原注|红}'),0,'{改后|绿}');
  assert.equal(fmtEdited,'正文 ==**重要概念**=={改后|绿} 后文');

  // 3. Annotation Center rewriteNoteItem uses relocated offsets in Live Preview & catches stale errors without corrupting text.
  const notices=[];
  const {Annotations}=loadModule('annotations.js',{
    obsidian:{...obsidianStub,Notice:class{constructor(m){notices.push(m);}}},
    '@codemirror/view':{},'@codemirror/language':{},
  });
  let editorDoc='新增前言段落，把后续行全部往后推了很远。\n\n测试 ==旧目标=={旧批注|红} 尾文';
  const origDoc='测试 ==旧目标=={旧批注|红} 尾文';
  const staleItem=A.collectNoteAnnotations(origDoc)[0];
  const offsetToPos=off=>{const before=editorDoc.slice(0,off).split('\n');return {line:before.length-1,ch:before.at(-1).length};};
  const posToOffset=pos=>{const ls=editorDoc.split('\n');return ls.slice(0,pos.line).reduce((n,l)=>n+l.length+1,0)+pos.ch;};
  const editor={
    getValue:()=>editorDoc,
    offsetToPos,
    replaceRange(rep,from,to){editorDoc=editorDoc.slice(0,posToOffset(from))+rep+editorDoc.slice(posToOffset(to));},
  };
  const ann=new Annotations({
    app:{workspace:{on(){},getLeavesOfType:()=>[{view:{file:{path:'n.md'},getMode:()=>'source',editor}}]},vault:{}},
    data:{settings:{}},
  });
  const ok=await ann.rewriteNoteItem('n.md',staleItem,'{已改|绿}');
  assert.equal(ok,true);
  assert.equal(editorDoc,'新增前言段落，把后续行全部往后推了很远。\n\n测试 ==旧目标=={已改|绿} 尾文');
  const missingOk=await ann.rewriteNoteItem('n.md',staleItem,'{再改}');
  assert.equal(missingOk,false,'stale mismatch is caught and reported via Notice');
  assert.match(notices.at(-1),/已变化/);

  // 4. Multi-line selection in add() is rejected cleanly.
  let modalOpened=false;
  ann.openModal=()=>{modalOpened=true;};
  ann.add({getSelection:()=>'第一行\n第二行',replaceSelection(){throw Error('should not write');}});
  assert.equal(modalOpened,false);
  assert.match(notices.at(-1),/单行/);

  // 5. Inset margin connector routes down in the margin to gapY before crossing horizontally into the text column.
  const conn=A.buildMarginConnector('right','solid',{x:280,y:120},{x:100,y:40},'bottom',240);
  // Two cubic segments (margin drop to elbow x=240, y=48, then horizontal along y=48 to x=100, y=40).
  assert.match(conn.lines[0],/^M280 120 C.* 240 48 C.* 48 100 40$/);

  // 6. TypingMotion re-schedules caret measurement on viewportChanged (scrolling cursor out & back).
  const tmSrc=fs.readFileSync(path.join(root,'src/features/typing-motion.js'),'utf8');
  assert.match(tmSrc,/update\.geometryChanged\|\|update\.viewportChanged\|\|update\.focusChanged/);
});

test('round-2 regression guards: single-equals targets, inline fence guard, modal single-submit, cross-file cursor, split-pane rewrite and ruler forgetPath',async()=>{
  // 1. Single '=' inside highlight target works in annotation parser and ScrollRuler heading cleaner.
  const eqDoc='公式 ==x = 1=={赋值} 与 ==$y = 2$=={方程}';
  const eqItems=A.collectNoteAnnotations(eqDoc);
  assert.equal(eqItems.length,2);
  assert.equal(eqItems[0].target,'x = 1');assert.equal(eqItems[0].note,'赋值');
  assert.equal(eqItems[1].target,'$y = 2$');assert.equal(eqItems[1].note,'方程');
  const {cleanHeading}=loadModule('scroll-ruler.js',{obsidian:obsidianStub,'../core':require('../src/core')});
  assert.equal(cleanHeading('## 推导 ==x = 1=={赋值}'),'推导 x = 1');

  // 2. Inline triple-backtick code span at line start does not open a fenced code block.
  const fenceDoc='```inline``` 正文 ==第一处=={可见}\n\n下一段 ==第二处=={也可见}';
  const fenceItems=A.collectNoteAnnotations(fenceDoc);
  assert.equal(fenceItems.length,2);
  assert.deepEqual(fenceItems.map(x=>x.target),['第一处','第二处']);

  // 3. plainTarget handles nested emphasis, titled Markdown links, escapes, and heading wikilinks.
  assert.equal(A.plainTarget('**粗体 *斜体***'),'粗体 斜体');
  assert.equal(A.plainTarget('*斜体 **粗体***'),'斜体 粗体');
  assert.equal(A.plainTarget('foo_bar_baz'),'foo_bar_baz');
  assert.equal(A.plainTarget('[链接](https://example.com "标题")'),'链接');
  assert.equal(A.plainTarget('\\*字面星号\\*'),'*字面星号*');
  assert.equal(A.plainTarget('[[Page#Section]]'),'Page > Section');

  // 4. AnnotationModal submits only once on Enter / Ctrl+Enter and stops event propagation.
  let submitCount=0;
  const fdoc=fakeDocument();
  const makeNode=()=>{
    const listeners=[];
    const node={
      listeners,ownerDocument:fdoc,dataset:{},style:{setProperty(){},removeProperty(){}},
      addEventListener(type,fn){listeners.push([type,fn]);},
      createEl(){return makeNode();},
      createDiv(){return makeNode();},
      createSpan(){return makeNode();},
      appendChild(){},replaceChildren(){},empty(){},addClass(){},
      setAttribute(){},focus(){},select(){},
      classList:{add(){},remove(){},toggle(){}},
    };
    return node;
  };
  const inputNode=makeNode();
  const modalBase=class{
    constructor(app){this.app=app;this.titleEl={setText(){}};this.contentEl=makeNode();this.modalEl=makeNode();}
    setTitle(){}
    close(){}
  };
  const settingStub=class{
    setName(){return this;}
    addText(fn){fn({inputEl:inputNode,setValue(){return this;},setPlaceholder(){return this;},onChange(){return this;}});return this;}
    addToggle(fn){fn({setValue(){return this;},onChange(){return this;}});return this;}
    addDropdown(fn){fn({addOption(){return this;},setValue(){return this;},onChange(){return this;}});return this;}
    addButton(fn){fn({setButtonText(){return this;},setCta(){return this;},setWarning(){return this;},onClick(){return this;}});return this;}
    addExtraButton(fn){fn({setIcon(){return this;},setTooltip(){return this;},onClick(){return this;}});return this;}
  };
  const {AnnotationModal}=loadModule('annotations.js',{
    obsidian:{...obsidianStub,Modal:modalBase,Setting:settingStub,Notice:class{constructor(m){this.m=m;}}},
    '@codemirror/view':{},'@codemirror/language':{},
  });
  const modal=new AnnotationModal({},{note:'批注',dir:'se',color:'blue',line:'solid',highlight:true},{title:'新建',action:'添加'},()=>{submitCount++;});
  modal.onOpen();
  let stopped=false;
  const ev={key:'Enter',ctrlKey:true,metaKey:false,isComposing:false,preventDefault(){},stopPropagation(){stopped=true;}};
  for(const [type,fn] of inputNode.listeners)if(type==='keydown')fn(ev);
  for(const [type,fn] of modal.modalEl.listeners)if(type==='keydown')fn(ev);
  assert.equal(submitCount,1,'re-entrancy guard prevents double submit');
  assert.equal(stopped,true,'input keydown stops propagation to modalEl');

  // 5. Leading/trailing '=' selection is rejected cleanly in add() and quickAdd().
  const notices=[];
  const annMod=loadModule('annotations.js',{
    obsidian:{...obsidianStub,Notice:class{constructor(m){notices.push(m);}}},
    '@codemirror/view':{},'@codemirror/language':{},
  });
  const ann=new annMod.Annotations({app:{workspace:{on(){}},vault:{}},data:{settings:{}}});
  let opened=false;ann.openModal=()=>{opened=true;};ann.openQuickModal=()=>{opened=true;};
  ann.add({getSelection:()=>'=开头'});
  assert.equal(opened,false);assert.match(notices.at(-1),/不含 ==/);
  ann.quickAdd({getSelection:()=>'结尾=',getCursor:()=>({line:0,ch:0}),getLine:()=>'结尾='});
  assert.equal(opened,false);

  // 6. Split-pane rewriteNoteItem prefers source leaf over preview leaf for the same file.
  let sourceDoc='测试 ==锚点=={旧注|蓝}';
  const sourceLeaf={view:{file:{path:'same.md'},getMode:()=>'source',editor:{
    getValue:()=>sourceDoc,
    offsetToPos:off=>({line:0,ch:off}),
    replaceRange(rep,from,to){sourceDoc=sourceDoc.slice(0,from.ch)+rep+sourceDoc.slice(to.ch);},
  }}};
  const previewLeaf={view:{file:{path:'same.md'},getMode:()=>'preview',editor:{getValue(){throw Error('preview editor should not be used');}}}};
  let vaultProcessCalled=false;
  const splitAnn=new annMod.Annotations({
    app:{workspace:{on(){},getLeavesOfType:()=>[previewLeaf,sourceLeaf]},vault:{async process(){vaultProcessCalled=true;}}},
    data:{settings:{}},
  });
  const item=A.collectNoteAnnotations(sourceDoc)[0];
  assert.equal(await splitAnn.rewriteNoteItem('same.md',item,'{新注|绿}'),true);
  assert.equal(sourceDoc,'测试 ==锚点=={新注|绿}');
  assert.equal(vaultProcessCalled,false);

  // 7. ScrollRuler.forgetPath cancels pending memory writes for deleted files/folders.
  const rf=rulerFixture();
  let clearedTimer=false;
  rf.ruler.plugin.saveReading=()=>{};
  rf.entry.win.setTimeout=()=>99;
  rf.entry.win.clearTimeout=id=>{if(id===99)clearedTimer=true;};
  rf.entry.filePath='docs/a.md';
  rf.entry.savedMemory={p:0.5,at:1};
  rf.entry.resumeFraction=0.5;
  rf.entry.resume.hidden=false;
  rf.ruler.queueMemory(rf.entry,{p:0.6,at:2});
  rf.ruler.forgetPath('docs');
  assert.equal(clearedTimer,true);
  assert.equal(rf.entry.pendingMemory,null);
  assert.equal(rf.entry.savedMemory,null);
  assert.equal(rf.entry.resume.hidden,true);

  // 8. Round-2 CSS guards for annotations & scroll ruler.
  const pluginCss=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(pluginCss,/--aw-ac-hover-bg: color-mix\(/);
  assert.match(pluginCss,/--aw-annot-nudge: 0px !important;/);
  assert.match(pluginCss,/\.callout:not\(\[data-callout="table"\]\):has\(\.aw-annot\),[\s\S]*?\{overflow: visible;\}/);
  assert.match(pluginCss,/body\.theme-dark \.aw-ruler \.aw-ruler-hmark\.is-current/);
  assert.match(pluginCss,/\.aw-has-right-margin-annot \.aw-ruler:not\(\.is-dragging\) \.aw-ruler-label/);
});

test('round-3 guards: multi-backtick spans, multiline comments, callout fences, CRLF duplicate rewrite, split-pane jump, in-flight rename race and ruler renamePath',async()=>{
  // 1. Double-backtick inline code containing single backtick does not swallow downstream annotations;
  //    blockquote fences and multi-line %% / <!-- comments never emit phantom annotations.
  const complex=[
    '双反引号 ``a`b`` 后方的 ==真实标注=={应该可见} 和 `c`',
    '> [!tip]',
    '> ```',
    '> ==围栏假标注=={不应出现}',
    '> ```',
    '%%',
    '==多行注释假标注=={不应出现}',
    '%%',
    '<!--',
    '==HTML注释假标注=={不应出现}',
    '-->',
    '代码中的 `%%` 不会开启注释 ==之后仍可见=={正常}',
  ].join('\n');
  const found=A.collectNoteAnnotations(complex);
  assert.deepEqual(found.map(x=>x.target),['真实标注','之后仍可见']);
  assert.equal(A.plainTarget('``a`b``'),'a`b');

  // 2. CRLF vs LF duplicate annotation rewrite uses (lineIndex, markFrom) so the 2nd duplicate is rewritten accurately.
  const crlf='# 标题\r\n\r\n行 ==同目标=={同注|蓝} 与 ==同目标=={同注|蓝} 尾\r\n';
  const lf=crlf.replace(/\r\n/g,'\n');
  const crlfItems=A.collectNoteAnnotations(crlf);
  assert.equal(crlfItems.length,2);
  const rewritten=A.replaceNoteAnnotation(lf,crlfItems[1],'{第二条已改|红}');
  assert.equal(rewritten,'# 标题\n\n行 ==同目标=={同注|蓝} 与 ==同目标=={第二条已改|红} 尾\n');

  // 3. VaultAnnotationIndex.update snapshots path before await so in-flight rename cannot wipe the renamed file.
  const {VaultAnnotationIndex}=loadModule('annotation-center.js',{obsidian:obsidianStub});
  let rejectRead;
  const idx=new VaultAnnotationIndex(()=>new Promise((_res,rej)=>{rejectRead=rej;}));
  const f={path:'old.md',basename:'old'};
  await idx.update(f,'==A=={保留}');
  const pending=idx.update(f).catch(()=>{});
  f.path='new.md';f.basename='new';
  idx.rename('old.md',f);
  rejectRead(Error('ENOENT'));
  await pending;
  assert.equal(idx.entries().length,1);
  assert.equal(idx.entries()[0].file.path,'new.md');

  // 4. Split-pane openLeafForPath prefers the currently active leaf showing the same file.
  const annMod=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const leftLeaf={view:{file:{path:'same.md'}}},rightLeaf={view:{file:{path:'same.md'}}};
  const splitAnn=new annMod.Annotations({
    app:{workspace:{on(){},getLeavesOfType:()=>[leftLeaf,rightLeaf]},vault:{}},
    data:{settings:{}},
  });
  splitAnn.lastMarkdownLeaf=rightLeaf;
  assert.equal(await splitAnn.openLeafForPath('same.md'),rightLeaf);

  // 5. annotationAt ignores inline code & fenced code literals, and edit() rejects stale documents.
  let edText='正文 `==假标注=={代码内}` 与 ==真标注=={原注}';
  const ed={
    getValue:()=>edText,
    getLine:()=>edText,
    getCursor:()=>({line:0,ch:7}),
    replaceRange(){throw Error('must not mutate stale doc');},
  };
  assert.equal(splitAnn.annotationAt(ed),null,'inline code literal ignored');
  ed.getCursor=()=>({line:0,ch:24});
  const realAt=splitAnn.annotationAt(ed);
  assert.ok(realAt&&realAt.note==='原注');
  let capturedSubmit=null;
  splitAnn.openModal=(_s,_l,submit)=>{capturedSubmit=submit;};
  splitAnn.edit(ed,realAt);
  edText='文档已被外部修改';
  assert.throws(()=>capturedSubmit({note:'新注',dir:'se',color:'blue',line:'double',highlight:true}),/已变化/);

  // 6. ScrollRuler.renamePath remaps pendingMemory and filePath without resurrecting the old path.
  const rf=rulerFixture();
  rf.ruler.plugin.saveReading=()=>{};
  rf.entry.win.setTimeout=()=>42;
  rf.entry.win.clearTimeout=()=>{};
  rf.entry.filePath='old.md';
  rf.ruler.queueMemory(rf.entry,{p:0.5,at:1});
  rf.ruler.renamePath('old.md','new.md');
  assert.equal(rf.entry.filePath,'new.md');
  assert.equal(rf.entry.pendingMemory.path,'new.md');
});

test('round-4 guards: unmasked annotation bodies, table pipe escaping, math/colored targets, mixed EOL, math ~~~ fence, ruler virtualization/folding/flush, and Reading View applyScrollDelayed',async()=>{
  // 1. Inline code, pure code, inline math, and escaped $ inside {note} stay intact (never blanked).
  const richDoc=[
    '行内代码 ==重要概念=={见 `foo` 定义} 与 ==纯代码=={`bar`}',
    '公式 ==时间复杂度=={上界为 $O(n \\log n)$ 推导} 与 ==价格区间=={\\$5-\\$10}',
    '$$',
    '~~~ x = 1',
    '$$',
    '之后 ==公式后目标=={不应被吞掉}',
  ].join('\n');
  const rich=A.collectNoteAnnotations(richDoc);
  assert.deepEqual(rich.map(x=>[x.target,x.note]),[
    ['重要概念','见 `foo` 定义'],
    ['纯代码','`bar`'],
    ['时间复杂度','上界为 $O(n \\log n)$ 推导'],
    ['价格区间','\\$5-\\$10'],
    ['公式后目标','不应被吞掉'],
  ]);

  // 2. GFM table escaped "\|" parses cleanly without trailing backslash, and table edits auto-escape "|".
  const tbl='| 算法 | 说明 |\n| --- | --- |\n| 归并 | ==O(n log n)=={最优\\|红} |';
  const tblItems=A.collectNoteAnnotations(tbl);
  assert.equal(tblItems.length,1);
  assert.equal(tblItems[0].note,'最优');
  assert.equal(tblItems[0].color,'red');
  assert.equal(A.replaceSectionAnnotation(tbl,'O(n log n)',{...A.DEFAULTS,note:'最优',color:'red'},0,'{已改|绿}'),
    '| 算法 | 说明 |\n| --- | --- |\n| 归并 | ==O(n log n)=={已改\\|绿} |');

  // 3. Inline math target ($O(n)$ vs MathJax 𝑂(𝑛)/O(n)), Obsidian 1.15.1 colored highlight (🔵), and escaped \$ in note match in Reading View.
  assert.equal(A.matchesTarget('$O(n)$','𝑂(𝑛)'),true);
  assert.equal(A.matchesTarget('$O(n)$','O(n)'),true);
  assert.equal(A.matchesTarget('🔵蓝标重点','蓝标重点'),true);
  assert.equal(A.replaceSectionAnnotation('==$O(n)$=={原注}','𝑂(𝑛)',{...A.DEFAULTS,note:'原注'},0,'{改注}'),'==$O(n)$=={改注}');
  assert.equal(A.replaceSectionAnnotation('==🔵蓝标重点=={原注}','蓝标重点',{...A.DEFAULTS,note:'原注'},0,'{改注}'),'==🔵蓝标重点=={改注}');
  assert.equal(A.replaceSectionAnnotation('==价格=={\\$5-\\$10}','价格',{...A.DEFAULTS,note:'$5-$10'},0,'{改注}'),'==价格=={改注}');

  // 4. Mixed CRLF/LF section rewrite preserves per-line EOLs without TypeError.
  const mixed='行0\r\n行1\n行2 ==目标=={旧注}\r\n行3\n';
  const mixedOut=A.replaceSectionAnnotation(mixed,'目标',{...A.DEFAULTS,note:'旧注'},0,'{新注}');
  assert.equal(mixedOut,'行0\r\n行1\n行2 ==目标=={新注}\r\n行3\n');
  assert.equal(A.spliceLines('A\r\nB\nC\r\nD',1,1,['B2']),'A\r\nB2\nC\r\nD');

  // 5. ScrollRuler.fractions estimates unmeasured (height=0) virtualized sections and excludes hidden (shown=false) folded sections.
  const rf=rulerFixture();
  const sizer={getBoundingClientRect:()=>({top:0})};
  const scroller={scrollHeight:1000,scrollTop:0,clientWidth:800,querySelector:()=>sizer,getBoundingClientRect:()=>({top:0})};
  const view={
    file:{path:'long.md'},
    getMode:()=>'preview',
    previewMode:{renderer:{sections:[
      {start:{line:0},end:{line:1},height:100,computed:true,shown:true,el:{isConnected:true,offsetParent:{},getBoundingClientRect:()=>({top:0})}},
      {start:{line:2},end:{line:3},height:100,computed:true,shown:false},
      {start:{line:4},end:{line:5},height:0,computed:false,shown:true},
      {start:{line:6},end:{line:7},height:0,computed:false,shown:true},
    ]}},
  };
  const fracs=rf.ruler.fractions(view,scroller,[{line:0,level:1},{line:4,level:2},{line:6,level:2}]);
  // Section 1 is folded (0px), section 2 starts at 100px (0.1), section 3 starts at 200px (0.2) via mean height 100px.
  assert.deepEqual(fracs,[0,0.1,0.2]);

  // 6. ScrollRuler.flushAllMemory flushes pending memory on quit/unload.
  const saved=[];
  rf.ruler.plugin.saveReading=(p,s)=>saved.push([p,s]);
  rf.entry.win.setTimeout=()=>77;
  rf.entry.win.clearTimeout=()=>{};
  rf.entry.filePath='flush.md';
  rf.ruler.queueMemory(rf.entry,{p:0.42,at:1});
  rf.ruler.flushAllMemory();
  assert.equal(saved.length,1);
  assert.equal(saved[0][0],'flush.md');

  // 7. Reading View jumpToAnnotation passes {center: true, highlight: true} to previewMode.renderer.applyScrollDelayed.
  const annMod=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  let scrollCall=null;
  const rvLeaf={view:{
    file:{path:'fold.md'},
    getMode:()=>'preview',
    contentEl:{querySelectorAll:()=>[]},
    previewMode:{renderer:{applyScrollDelayed(line,opts){scrollCall={line,opts};}}},
  }};
  const jAnn=new annMod.Annotations({
    app:{workspace:{on(){},getLeavesOfType:()=>[rvLeaf],setActiveLeaf(){},revealLeaf(){}},vault:{}},
    data:{settings:{}},
  });
  await jAnn.jumpToAnnotation('fold.md',{lineIndex:42,markFrom:0,to:10,target:'折叠目标',note:'注',dir:'se',color:'blue',line:'double',highlight:true});
  assert.equal(scrollCall?.line,42);
  assert.equal(scrollCall?.opts?.center,true);
  assert.equal(scrollCall?.opts?.highlight,true);
});

test('round-5 guards: annotation scanner edge cases, Live Preview masked target, Reading View inline-markdown {note} and RTL/embed margin guards',()=>{
  // 1. Scanner skips 4-space indented code, non-standalone $$ blocks, and handles backticks inside HTML/Obsidian comments.
  const doc=[
    '    ==indented fake=={skip}',
    '',
    '- 列表项',
    '    ==列表续行合法=={ok}',
    '',
    '$$ a + b',
    '==math block fake=={skip}',
    '$$',
    '<!-- `foo --> bar`',
    '==after html comment=={found1}',
    '%%',
    '`foo %% bar`',
    '==after obs comment=={found2}',
    '`<!--` ==after code html=={found3}',
  ].join('\n');
  const found=A.collectNoteAnnotations(doc);
  assert.deepEqual(found.map(x=>[x.target,x.note]),[
    ['列表续行合法','ok'],
    ['after html comment','found1'],
    ['after obs comment','found2'],
    ['after code html','found3'],
  ]);

  // 2. Live Preview masked scanning preserves == inside inline code and inline math.
  const lpLine='目标：==use `a==b` here=={check equality} 以及 ==if $a==b$ then=={math check}';
  const lpMasked=A.maskVerbatimInLine(lpLine);
  const lpFound=A.findAnnotations(lpMasked,0,lpLine);
  assert.deepEqual(lpFound.map(x=>[lpLine.slice(x.targetFrom,x.targetTo),x.note]),[
    ['use `a==b` here','check equality'],
    ['if $a==b$ then','math check'],
  ]);

  // 3. Reading View matchesSpec matches rendered inline code, emphasis, and MathJax text back to source.
  assert.equal(A.replaceSectionAnnotation('==重要概念=={见 `foo` 定义}','重要概念',{...A.DEFAULTS,note:'见 foo 定义'},0,'{改注}'),'==重要概念=={改注}');
  assert.equal(A.replaceSectionAnnotation('==重点=={见 *说明*|红}','重点',{...A.DEFAULTS,note:'见 说明',color:'red'},0,'{改注|绿}'),'==重点=={改注|绿}');
  assert.equal(A.replaceSectionAnnotation('==时间复杂度=={上界为 $O(n \\log n)$ 推导}','时间复杂度',{...A.DEFAULTS,note:'上界为 𝑂(𝑛log\u2061𝑛) 推导'},0,'{已改公式}'),'==时间复杂度=={已改公式}');
});

test('round-6 annotation guards: rich editReading preserves Markdown, pipe-in-code/disambig DOM parsing, scanner edge cases, LP %% closing line and MathJax rewrites',async()=>{
  // 1. Escaped backticks, loose list continuation, tab sub-list, blockquote 3 spaces, indented $$ & unclosed > $$, back-to-back ==a====b==.
  const doc=[
    '\\`hello ==转义后目标=={不应屏蔽} \\`',
    '',
    '- 列表项',
    '',
    '    ==松散列表续行=={续行应扫描}',
    '',
    '- 父项',
    '\t- ==Tab子列表=={Tab应扫描}',
    '',
    '>    ==引用三空格=={引用应扫描}',
    '',
    '    $$',
    '',
    '==缩进美元之后=={不应被吞}',
    '',
    '> $$',
    '> x',
    '',
    '==引用外目标=={离开引用应复位}',
    '',
    '==a====b=={紧邻目标}',
  ].join('\n');
  const items=A.collectNoteAnnotations(doc);
  assert.deepEqual(items.map(x=>[x.target,x.note]),[
    ['转义后目标','不应屏蔽'],
    ['松散列表续行','续行应扫描'],
    ['Tab子列表','Tab应扫描'],
    ['引用三空格','引用应扫描'],
    ['缩进美元之后','不应被吞'],
    ['引用外目标','离开引用应复位'],
    ['b','紧邻目标'],
  ]);

  // 2. Live Preview multi-line %% comment closing line still shows annotations after closing %%.
  const lpText='%%\ncomment body\n%% ==多行注释尾行=={尾行应显示}';
  const lpLines=lpText.split('\n');
  let off=0;
  const lpMeta=lpLines.map((t,idx)=>{const from=off,to=off+t.length;off=to+1;return {number:idx+1,from,to,text:t};});
  const cmDoc={
    lines:lpMeta.length,
    line:n=>lpMeta[n-1],
    lineAt:pos=>lpMeta.find(l=>pos>=l.from&&pos<=l.to)||lpMeta[lpMeta.length-1],
  };
  const lpFound=A.collectDocRangeAnnotations(cmDoc,[{from:lpMeta[2].from,to:lpMeta[2].to}]);
  assert.equal(lpFound.length,1);
  assert.equal(lpText.slice(lpFound[0].targetFrom,lpFound[0].targetTo),'多行注释尾行');

  // 3. Reading View consumeReadingAnnotation keeps <code>a|红</code> unsplit and strips |右下 on disambiguated {*a*|红|右下}.
  const {Annotations}=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const ra=new Annotations({app:{workspace:{on(){}},vault:{}},data:{settings:{}}});
  const mkNode=(tag,txt,children=[])=>{
    const el={nodeType:1,tagName:tag,textContent:txt,childNodes:children,children,removed:false,remove(){this.removed=true;},querySelector:()=>null};
    for(let i=0;i<children.length;i++)children[i].nextSibling=children[i+1]||null;
    return el;
  };
  const mkText=txt=>({nodeType:3,textContent:txt,removed:false,remove(){this.removed=true;}});
  const mkDoc=()=>({
    createDocumentFragment:()=>{const f={nodes:[],appendChild(n){this.nodes.push(n);}};return f;},
    createTextNode:t=>mkText(t),
  });
  const linkChain=(...nodes)=>{for(let i=0;i<nodes.length;i++)nodes[i].nextSibling=nodes[i+1]||null;return nodes[0];};

  const pipeMark=linkChain(mkNode('MARK','管道目标'),mkText('{'),mkNode('CODE','a|红'),mkText('}'));
  const pipeRes=ra.consumeReadingAnnotation(pipeMark,mkDoc());
  assert.equal(pipeRes.found.color,'blue','|红 inside <code> is not an option');
  assert.equal(pipeRes.found.note,'a|红');
  assert.equal(pipeRes.nodes.nodes.length,1);
  assert.equal(pipeRes.nodes.nodes[0].tagName,'CODE');

  const disMark=linkChain(mkNode('MARK','消歧目标'),mkText('{'),mkNode('EM','a'),mkText('|红|右下}'));
  const disRes=ra.consumeReadingAnnotation(disMark,mkDoc());
  assert.equal(disRes.found.dir,'se');
  assert.equal(disRes.found.color,'blue');
  assert.equal(disRes.found.note,'a|红');
  assert.deepEqual(disRes.nodes.nodes.map(n=>n.tagName||n.textContent),['EM','|红'],'|右下 stripped from rich DOM');

  // 4. editReading preserves raw Markdown (`code`) when user only changes colour, and MathJax \alpha / $x^2$ rewrites succeed.
  let richDisk='==富文本目标=={看 `code` 说明}\n==希腊目标=={$\\alpha$}\n==$x^2$=={目标上标}';
  const file={path:'r6.md',extension:'md'};
  const editorAnn=new Annotations({
    app:{
      workspace:{on(){},getLeavesOfType:()=>[{view:{file,containerEl:{contains:()=>true}}}]},
      vault:{async process(_f,fn){richDisk=fn(richDisk);}},
    },
    data:{settings:{}},
  });
  const info={lineStart:0,lineEnd:2,text:richDisk};
  const noteFake={closest:()=>null};
  editorAnn.noteMeta.set(noteFake,{el:{},ctx:{getSectionInfo:()=>info},target:'富文本目标',spec:{...A.DEFAULTS,note:'看 code 说明'},ordinal:0,sectionIndex:0,sectionTotal:3});
  editorAnn.openModal=(spec,_l,submit)=>{
    assert.equal(spec.note,'看 `code` 说明','editReading loads raw Markdown instead of flattened text');
    submit({...spec,color:'red'});
  };
  editorAnn.editReading(noteFake);
  await new Promise(r=>setImmediate(r));
  assert.match(richDisk,/==富文本目标==\{看 `code` 说明\|红\}/,'backticks survived colour-only save');

  assert.equal(
    A.replaceSectionAnnotation(richDisk,'希腊目标',{...A.DEFAULTS,note:'α'},0,'{$\\beta$}',{sectionIndex:1,sectionTotal:3}),
    '==富文本目标=={看 `code` 说明|红}\n==希腊目标=={$\\beta$}\n==$x^2$=={目标上标}',
  );
  assert.equal(
    A.replaceSectionAnnotation(richDisk,'x2',{...A.DEFAULTS,note:'目标上标'},0,'{改后上标}',{sectionIndex:2,sectionTotal:3}),
    '==富文本目标=={看 `code` 说明|红}\n==希腊目标=={$\\alpha$}\n==$x^2$=={改后上标}',
  );
});

test('round-7 annotation & ruler guards: parser state machine, fast off-screen scanning, embed margin isolation, MathJax jump/sync, clipboard & ruler memory',async()=>{
  // 1. JS-2: > line inside fenced code block inside list item never corrupts listIndents or locks fence open.
  const fencedInList=[
    '10. item',
    '    ```md',
    '> quoted inside fence',
    '    ```',
    '    ==围栏后目标=={恢复扫描}',
    '',
    '10. ```md',
    '    ==行内围栏跳过=={不应扫描}',
    '    ```',
    '    ==行内围栏后=={应扫描}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(fencedInList).map(x=>[x.target,x.note]),[
    ['围栏后目标','恢复扫描'],
    ['行内围栏后','应扫描'],
  ]);

  // 2. JS-3: heading/HR/table after list pops listIndents; comment-only lines leave inParagraph=false so 4-space indented code is skipped.
  const blockBreaks=[
    '- list item',
    '# Heading',
    '    ==缩进代码1=={跳过}',
    '',
    '- list item',
    '---',
    '    ==缩进代码2=={跳过}',
    '',
    '%%',
    'multi-line comment',
    '%%',
    '    ==注释后缩进代码=={跳过}',
    '',
    '<!-- single comment -->',
    '    ==HTML注释后缩进=={跳过}',
    '',
    '%%',
    'comment',
    '%% ==尾行可见=={显示}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(blockBreaks).map(x=>[x.target,x.note]),[
    ['尾行可见','显示'],
  ]);

  // 3. JS-9: even-backslash $$ closes mathBlock; backticks inside inline math never pair across math spans; $a\\$ closes inline math.
  const mathEdge=[
    '$$',
    'a = 1 \\\\$$',
    '==双反斜杠后=={公式已闭合}',
    '$``x\'\'$ and ==Important=={Key} and $``y\'\'$',
    '$a\\\\$ and ==数学后=={可见}',
    'price $5 and $$x$$ and ==美元后=={可见}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(mathEdge).map(x=>[x.target,x.note]),[
    ['双反斜杠后','公式已闭合'],
    ['Important','Key'],
    ['数学后','可见'],
    ['美元后','可见'],
  ]);

  // 4. JS-7: collectDocRangeAnnotations fast-path skips off-screen inline masking while preserving exact state on 5000-line docs.
  const bigLines=[];
  for(let i=0;i<4990;i++)bigLines.push(`Line ${i} with \`code\` and $x_${i}$ and plain text`);
  bigLines.push('%%','comment open','%% ==尾段目标=={可见}');
  let offset=0;
  const lineMeta=bigLines.map((t,idx)=>{const from=offset,to=offset+t.length;offset=to+1;return {number:idx+1,from,to,text:t};});
  const bigDoc={lines:lineMeta.length,line:n=>lineMeta[n-1],lineAt:pos=>lineMeta.find(l=>pos>=l.from&&pos<=l.to)||lineMeta.at(-1)};
  const tailRange=[{from:lineMeta[4990].from,to:lineMeta[4992].to}];
  const t0=Date.now();
  const rangeHits=A.collectDocRangeAnnotations(bigDoc,tailRange);
  const elapsed=Date.now()-t0;
  assert.equal(rangeHits.length,1);
  assert.equal(rangeHits[0].note,'可见');
  assert.ok(elapsed<200,`5000-line range scan stayed fast (${elapsed}ms)`);

  // 5. JS-4 + JS-5 + JS-13 + JS-14 in Annotations.
  const {Annotations,restoreMarginSizer}=loadModule('annotations.js',{obsidian:obsidianStub,'@codemirror/view':{},'@codemirror/language':{}});
  const hostContentClasses=new Set(['aw-has-right-margin-annot']);
  const hostContent={classList:{remove:c=>hostContentClasses.delete(c),toggle:(c,v)=>v?hostContentClasses.add(c):hostContentClasses.delete(c)}};
  const embedSizer={
    isConnected:true,
    classList:{remove(){}},
    querySelectorAll:()=>[],
    getBoundingClientRect:()=>({left:0,top:0,width:400,height:200}),
    closest:sel=>sel.includes('.markdown-embed')?{}:sel==='.view-content'?hostContent:null,
  };
  restoreMarginSizer(embedSizer);
  assert.equal(hostContentClasses.has('aw-has-right-margin-annot'),true,'embed sizer never strips host right-margin class');

  const ann=new Annotations({app:{workspace:{on(){},containerEl:{ownerDocument:{defaultView:{navigator:{clipboard:{async writeText(){mainClips++;}}}}}}},vault:{}},data:{settings:{}}});
  let mainClips=0,popClips=0;
  ann.scheduleMargin(embedSizer);
  assert.equal(ann.marginStates.size,0,'embed sizer never registers ResizeObserver');

  // JS-5: readingNodeText inside consumeReadingAnnotation keeps sibling text around MathJax assistive MML.
  const mkNode=(tag,txt,children=[],mml=null)=>{
    const el={nodeType:1,tagName:tag,textContent:txt,childNodes:children,children,removed:false,remove(){this.removed=true;},querySelector:sel=>sel==='mjx-assistive-mml'?mml:null};
    for(let i=0;i<children.length;i++)children[i].nextSibling=children[i+1]||null;
    return el;
  };
  const mkText=txt=>({nodeType:3,textContent:txt,removed:false,remove(){this.removed=true;}});
  const mjx=mkNode('MJX-CONTAINER','xx',[],{textContent:'x'});
  const strong=mkNode('STRONG','前文 xx 后文',[mkText('前文 '),mjx,mkText(' 后文')],{textContent:'x'});
  const mMark=mkNode('MARK','目标');
  const mOpen=mkText('{'),mClose=mkText('}');
  mMark.nextSibling=mOpen;mOpen.nextSibling=strong;strong.nextSibling=mClose;
  const richConsumed=ann.consumeReadingAnnotation(mMark,null);
  assert.equal(richConsumed?.found?.note,'前文 x 后文');

  // JS-13: matchReadingItem & jumpToAnnotation fall back to sectionIndex/sameStyle for MathJax macro targets (==$\alpha$=={注}).
  const rawMath='==$\\alpha$=={注}';
  const mathItems=A.collectNoteAnnotations(rawMath);
  const mathNoteEl={};
  const mathMark={
    scrolled:false,flashed:false,
    classList:{add(){},remove(){}},
    getClientRects:()=>[{width:10,height:10}],
    scrollIntoView(){this.scrolled=true;},
    querySelector:sel=>sel==='.aw-annot'?mathNoteEl:null,
  };
  ann.noteMeta.set(mathNoteEl,{el:{},ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:0,text:rawMath})},target:'α',spec:{...A.DEFAULTS,note:'注'},ordinal:0,sectionIndex:0,sectionTotal:1});
  assert.equal(ann.matchReadingItem(mathMark,mathItems,-1),mathItems[0]);
  const mathView={file:{path:'math.md'},getMode:()=>'preview',contentEl:{querySelectorAll:()=>[mathMark]}};
  ann.openLeafForPath=async()=>({view:mathView});
  await ann.jumpToAnnotation('math.md',mathItems[0]);
  assert.equal(mathMark.scrolled,true,'MathJax symbol annotation scrolls directly into view');

  // JS-14: copyText prefers caller popout document clipboard over main window clipboard.
  const popDoc={defaultView:{navigator:{clipboard:{async writeText(){popClips++;}}}}};
  await ann.copyText('hi','ok',popDoc);
  assert.equal(popClips,1);assert.equal(mainClips,0);

  // 6. JS-11 + JS-12: ScrollRuler invalidates knownStarts on scrollHeight change, clears resumeFraction on idle/null flush, and keeps semantic memory when rulerHeadings is off.
  const savedReadings=[];
  const f=rulerFixture({
    settings:{scrollRuler:true,rulerHeadings:false,rulerMemory:true},
    headings:[{heading:'第一节',level:1,position:{start:{line:0}}},{heading:'第二节',level:2,position:{start:{line:20}}}],
    scrollHeight:2000,clientHeight:500,scrollTop:750,
  });
  f.ruler.plugin.saveReading=(path,sample)=>{savedReadings.push([path,sample]);};
  f.ruler.update(f.view);
  assert.equal(f.marks().length,0,'headings stay hidden when rulerHeadings=false');
  f.ruler.flushAllMemory();
  assert.equal(savedReadings.at(-1)[1].text,'第二节','semantic heading memory still anchors even with rulerHeadings=false');
  // Flushing null memory clears live resumeFraction and hides the resume marker.
  f.entry.savedMemory={p:0.5,line:20,text:'第二节',hp:0.5,at:1};
  f.entry.resumeFraction=0.5;f.entry.resume.hidden=false;
  f.entry.pendingMemory={path:f.entry.filePath,sample:null};
  f.ruler.flushMemory(f.entry);
  assert.equal(f.entry.savedMemory,null);assert.equal(f.entry.resumeFraction,null);assert.equal(f.entry.resume.hidden,true);
  // Idle note (non-scrolling) clears stale resumeFraction.
  f.entry.resumeFraction=0.4;f.scroller.scrollHeight=400;f.scroller.clientHeight=500;
  f.ruler.update(f.view);
  assert.equal(f.entry.resumeFraction,null);
  // JS-11: scrollHeight growth invalidates knownStarts cache in Reading View.
  f.scroller.scrollHeight=2000;f.scroller.clientHeight=500;
  let secH=100;
  const sec0={start:{line:0},end:{line:10},height:100,shown:true,el:{isConnected:true,offsetParent:{},getBoundingClientRect:()=>({top:0})}};
  const sec1={start:{line:11},end:{line:30},height:100,shown:true,el:{isConnected:false,offsetParent:null}};
  f.view.getMode=()=>'preview';
  f.view.previewMode={renderer:{sections:[sec0,sec1]}};
  f.ruler.fractions(f.view,f.scroller,[{text:'A',level:1,line:0},{text:'B',level:2,line:20}]);
  f.entry.knownStarts.set(1,1234);
  f.scroller.scrollHeight=2600;
  f.ruler.fractions(f.view,f.scroller,[{text:'A',level:1,line:0},{text:'B',level:2,line:20}]);
  assert.equal(f.entry.knownStarts.has(1),false,'scrollHeight change clears stale knownStarts');
});

test('round-8 annotation & ruler guards: currency $, escaped comments/highlights, code-protected comments, nested quotes/fences, embed-safe reading nav, brace guard, newline selection & CRLF duplicate jump',async()=>{
  // JS-1: currency pairs ($5)...($10) and trailing stray %% after $5 %% foo$bar %% never hide annotations.
  const c1=[
    'Price ($5) for ==Pro tier=={key} vs ($10)',
    '单价$5的==核心方案=={核对}总价$10',
    'Price $5 %% foo$bar %% ==real1d=={note1d}',
    '正常公式 $x+y$ 后面 ==公式后=={注}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(c1).map(x=>[x.target,x.note]),[
    ['Pro tier','key'],
    ['核心方案','核对'],
    ['real1d','note1d'],
    ['公式后','注'],
  ]);

  // JS-2: escaped \%% and \<!-- stay literal instead of commenting out the rest of the file.
  const c2=[
    'Use \\%% to start a comment. ==after_pct=={n2a}',
    'Use \\<!-- to comment. ==after_html=={n2b}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(c2).map(x=>x.target),['after_pct','after_html']);

  // JS-6: escaped \==target=={note} is ignored while \\==real=={ok} still matches.
  const c6='示例 \\==escaped=={n6} 与 \\\\==real=={ok}';
  assert.deepEqual(A.collectNoteAnnotations(c6).map(x=>x.target),['real']);

  // JS-7: plainTarget & cleanHeading protect inline code spans before stripping %%...%% comments.
  const {cleanHeading}=loadModule('scroll-ruler.js',{obsidian:{Component:class{},MarkdownView:class{}}});
  assert.equal(A.plainTarget('`%%comment%%`'),'%%comment%%');
  assert.equal(cleanHeading('## 使用 `%%comment%%` 注释'),'使用 %%comment%% 注释');
  assert.equal(cleanHeading('## 标题 `%%keep%%` %%drop%%'),'标题 %%keep%%');

  // JS-11: nested tab-blockquote (>\t>) keeps collectNoteAnnotations & collectDocRangeAnnotations identical.
  const c11='>\t> ==nested=={ok}';
  const full11=A.collectNoteAnnotations(c11);
  const cmDoc11={
    lines:1,
    line:()=>({number:1,from:0,text:c11}),
    lineAt:()=>({number:1,from:0,text:c11}),
  };
  const range11=A.collectDocRangeAnnotations(cmDoc11,[{from:0,to:c11.length}]);
  assert.equal(full11.length,1);
  assert.equal(range11.length,1);
  assert.equal(full11[0].target,'nested');

  // JS-12: list-item blockquote fences (- > ```js) and math blocks (- > $$) suppress annotations inside.
  const c12=[
    '- > ```js',
    '  > ==inside_fence=={fake}',
    '  > ```',
    '- > $$',
    '  > ==inside_math=={fake2}',
    '  > $$',
    '==outside=={real}',
  ].join('\n');
  assert.deepEqual(A.collectNoteAnnotations(c12).map(x=>x.target),['outside']);

  // JS-4, JS-5, JS-14, JS-15 in Annotations runtime.
  const notices=[];
  const annMod=loadModule('annotations.js',{
    obsidian:{...obsidianStub,Notice:class{constructor(m){notices.push(m);}}},
    '@codemirror/view':{},'@codemirror/language':{},
  });
  const ann=new annMod.Annotations({app:{workspace:{on(){},getLeavesOfType:()=>[],setActiveLeaf(){},revealLeaf(){}},vault:{}},data:{settings:{}}});

  // JS-5: consumeReadingAnnotation rejects '{' inside first text node before inline nodes.
  const mkT=t=>({nodeType:3,textContent:t,remove(){}});
  const gMark={nodeType:1,tagName:'MARK',textContent:'ghost'};
  const gHead=mkT('{a { b '),gCode={nodeType:1,tagName:'CODE',textContent:'x'},gTail=mkT('}');
  gMark.nextSibling=gHead;gHead.nextSibling=gCode;gCode.nextSibling=gTail;
  assert.equal(ann.consumeReadingAnnotation(gMark,null),null);

  // JS-4: ownReadingMarks excludes marks inside embedded notes while keeping host marks.
  const embedHost={isEmbed:true};
  const embedNoteEl={},hostNoteEl={};
  const embedMark={
    scrolled:false,closest:()=>embedHost,getClientRects:()=>[{width:10,height:10}],
    scrollIntoView(){this.scrolled=true;},classList:{add(){},remove(){}},
    querySelector:s=>s==='.aw-annot'?embedNoteEl:null,
  };
  const hostMark={
    scrolled:false,closest:()=>null,getClientRects:()=>[{width:10,height:10}],
    scrollIntoView(){this.scrolled=true;},classList:{add(){},remove(){}},
    querySelector:s=>s==='.aw-annot'?hostNoteEl:null,
  };
  const readingRoot={
    contains:el=>el===embedHost,
    querySelectorAll:()=>[embedMark,hostMark],
  };
  const hostRaw='![[child]]\n\n宿主第2行 ==重复目标=={注}';
  const hostItems=A.collectNoteAnnotations(hostRaw);
  ann.noteMeta.set(embedNoteEl,{el:{},ctx:{getSectionInfo:()=>({lineStart:0,lineEnd:2,text:'child'})},target:'重复目标',spec:{...A.DEFAULTS,note:'注'},ordinal:0,sectionIndex:0,sectionTotal:1});
  ann.noteMeta.set(hostNoteEl,{el:{},ctx:{getSectionInfo:()=>({lineStart:2,lineEnd:2,text:hostRaw})},target:'重复目标',spec:{...A.DEFAULTS,note:'注'},ordinal:0,sectionIndex:0,sectionTotal:1});
  const hostView={file:{path:'host.md'},getMode:()=>'preview',contentEl:{querySelector:s=>s==='.markdown-reading-view'?readingRoot:null}};
  ann.openLeafForPath=async()=>({view:hostView});
  await ann.jumpToAnnotation('host.md',hostItems[0]);
  assert.equal(embedMark.scrolled,false,'embed mark is ignored');
  assert.equal(hostMark.scrolled,true,'host mark scrolls into view');

  // JS-15: CRLF duplicate target jump falls back to (lineIndex, markFrom) when docFrom differs from LF.
  const lfDup='头行\n==重复=={注} 与 ==重复=={注}';
  const crlfDup=lfDup.replace(/\n/g,'\r\n');
  const lfItems=A.collectNoteAnnotations(lfDup);
  const dupNote0={},dupNote1={};
  const mkDupMark=(noteEl)=>({
    scrolled:false,closest:()=>null,getClientRects:()=>[{width:10,height:10}],
    scrollIntoView(){this.scrolled=true;},classList:{add(){},remove(){}},
    querySelector:s=>s==='.aw-annot'?noteEl:null,
  });
  const m0=mkDupMark(dupNote0),m1=mkDupMark(dupNote1);
  ann.noteMeta.set(dupNote0,{el:{},ctx:{getSectionInfo:()=>({lineStart:1,lineEnd:1,text:crlfDup})},target:'重复',spec:{...A.DEFAULTS,note:'注'},ordinal:0,sectionIndex:0,sectionTotal:2});
  ann.noteMeta.set(dupNote1,{el:{},ctx:{getSectionInfo:()=>({lineStart:1,lineEnd:1,text:crlfDup})},target:'重复',spec:{...A.DEFAULTS,note:'注'},ordinal:1,sectionIndex:1,sectionTotal:2});
  const dupView={file:{path:'dup.md'},getMode:()=>'preview',contentEl:{querySelector:()=>null,querySelectorAll:()=>[m0,m1]}};
  ann.openLeafForPath=async()=>({view:dupView});
  await ann.jumpToAnnotation('dup.md',lfItems[1]);
  assert.equal(m0.scrolled,false);
  assert.equal(m1.scrolled,true,'second duplicate matches via (lineIndex, markFrom) across CRLF/LF');

  // JS-14: add() & quickAdd() reject selections containing leading or trailing newlines.
  let modalOpened=false;
  ann.openModal=()=>{modalOpened=true;};
  ann.openQuickModal=()=>{modalOpened=true;};
  const nlEd={
    getSelection:()=>'\n| cell |',
    getCursor:k=>k==='from'?{line:0,ch:0}:{line:1,ch:8},
    getLine:()=>'| cell |',
    getValue:()=>'\n| cell |',
  };
  ann.add(nlEd);
  ann.quickAdd(nlEd);
  assert.equal(modalOpened,false);
  assert.match(notices.at(-1),/单行/);
});
