'use strict';
const {Component,MarkdownView,Modal,Notice,Setting,TFile,editorLivePreviewField}=require('obsidian');
const {ViewPlugin,Decoration,WidgetType}=require('@codemirror/view');
let syntaxTree=null;
try{({syntaxTree}=require('@codemirror/language'));}catch{}
const Core=require('../core');
const Format=require('./annotation-format');
const Center=require('./annotation-center');
const {parseAnnotation,findAnnotations,formatAnnotation,splitBodyOptions,targetClasses,noteTree,maskVerbatimInLine,collectNoteAnnotations,collectDocRangeAnnotations,matchesTarget,matchesSpec,sameSpec,splitLines,spliceLines,adaptReplacementForLine,findNoteAnnotationMatch,replaceNoteAnnotation,findSectionAnnotation,replaceSectionAnnotation,findAdjacentAnnotation,findClosestVisibleIndex,chooseMarginSide,distributeMarginNotes,buildMarginConnector,formatAnnotationSummary,DIRECTIONS,COLORS,LINES,MAX_NOTE}=Format;
const SVG='http://www.w3.org/2000/svg';
const STYLE_KEYS=['dir','color','custom','line','highlight'];
const EMBED_HOST='.markdown-embed,.inline-embed,.hover-popover';
const MARGIN_GAP=12,MARGIN_CONNECTOR_GAP=38,MARGIN_MIN_EXTRA=52,RULER_CLEARANCE=36,FLASH_MS=900;

function tint(el,spec){
  if(spec.color==='custom'&&spec.custom)el.style?.setProperty?.('--aw-annot-color',spec.custom);
  return el;
}
// The note element for an annotation (reading view and Live Preview build the same thing).
function build(doc,node){
  const el=node.svg?doc.createElementNS(SVG,node.tag):doc.createElement(node.tag);
  if(node.cls)el.className=node.cls;
  for(const [k,v] of Object.entries(node.attrs||{}))el.setAttribute(k,v);
  if(node.color)el.style.setProperty('--aw-annot-color',node.color);
  if(node.text!=null)el.textContent=node.text;
  for(const child of node.children||[])el.appendChild(build(doc,child));
  return el;
}
const noteNode=(doc,spec)=>build(doc,noteTree(spec));
function readingNodeText(node){
  if(!node)return '';
  if(node.nodeType===3)return String(node.textContent||'');
  if(node.nodeType&&node.nodeType!==1)return '';
  if(node.classList?.contains?.('aw-annot'))return '';
  const tag=String(node.tagName||node.tag||'').toUpperCase();
  if(tag==='MJX-CONTAINER'){
    const mml=node.querySelector?.('mjx-assistive-mml');
    return String(mml?mml.textContent:node.textContent||'');
  }
  if(node.childNodes?.length){
    let out='';
    for(const child of node.childNodes)out+=readingNodeText(child);
    return out;
  }
  return String(node.textContent||'');
}
const livePreview=state=>!editorLivePreviewField||state.field(editorLivePreviewField,false)===true;
const treeOf=state=>typeof syntaxTree==='function'?syntaxTree(state):null;
// Code, math, comments and front matter keep their text as written (reading view makes no
// highlight there either). Obsidian names a token's syntax node after its classes, joined by _.
const VERBATIM=/(?:^|_)(?:inline-code|hmd-codeblock|math|comment|hmd-frontmatter)(?:_|$)/;
const verbatim=(state,pos)=>{const t=treeOf(state);return t?VERBATIM.test(t.resolveInner(pos,1).type.name):false;};

// Keep row-start / row-end pinned notes inside the visible note column without moving their pin.
const clampPending=new WeakSet();
function clampNotes(root){
  if(!root?.querySelectorAll||typeof root.getBoundingClientRect!=='function')return;
  const box=root.closest?.('.markdown-preview-view,.cm-scroller')||root;
  if(typeof box.getBoundingClientRect!=='function')return;
  const bounds=box.getBoundingClientRect();
  if(!(bounds.width>40))return;
  const reads=[];
  for(const el of root.querySelectorAll('.aw-annot-pin .aw-annot-text')){
    if(el.closest?.('.aw-annot-in-margin')||typeof el.getBoundingClientRect!=='function')continue;
    const rect=el.getBoundingClientRect();
    if(!(rect.width>0))continue;
    const embedBox=el.closest?.('.markdown-embed-content');
    const eb=embedBox&&typeof embedBox.getBoundingClientRect==='function'?embedBox.getBoundingClientRect():null;
    const b=eb&&eb.width>40?eb:bounds;
    const cur=parseFloat(el.dataset?.awNudge||'0')||0;
    reads.push({el,cur,left:rect.left-cur,right:rect.right-cur,width:rect.width,minX:b.left+8,maxX:b.right-8});
  }
  for(const {el,cur,left,right,width,minX,maxX} of reads){
    const avail=maxX-minX;
    let next=0;
    if(width>=avail||left<minX)next=Math.round(minX-left);
    else if(right>maxX)next=Math.round(maxX-right);
    next=Math.max(-200,Math.min(200,next));
    if(next===cur)continue;
    if(next===0){if(el.dataset)delete el.dataset.awNudge;el.style?.removeProperty?.('--aw-annot-nudge');}
    else{if(el.dataset)el.dataset.awNudge=String(next);el.style?.setProperty?.('--aw-annot-nudge',next+'px');}
  }
}
function scheduleClamp(root){
  if(!root||typeof root.getBoundingClientRect!=='function'||clampPending.has(root))return;
  const raf=root.ownerDocument?.defaultView?.requestAnimationFrame;
  if(typeof raf!=='function'){clampNotes(root);return;}
  clampPending.add(root);
  raf(()=>{clampPending.delete(root);clampNotes(root);});
}

// Live Preview: the annotation is drawn unless the cursor is on it, in which case the source
// stays editable (as Obsidian does for its own formatting).
function editorExtension(){
  // Every annotation is pinned against its target's box, so the whole ==target=={note} is one
  // widget: the target words with the note inside them, built as in reading view. Placing the
  // note inside a mark instead depends on how CodeMirror nests this plugin's decorations with
  // Obsidian's own (which hide the == and tint the highlight); in one order the note ends up
  // outside the target and is placed against the whole line.
  class PinnedWidget extends WidgetType{
    constructor(spec,target){super();this.spec=spec;this.target=target;}
    eq(other){return other.target===this.target&&sameSpec(other.spec,this.spec);}
    toDOM(view){
      const doc=view.dom.ownerDocument,el=doc.createElement('span');
      el.className=targetClasses(this.spec,this.target).join(' ');tint(el,this.spec);
      el.appendChild(doc.createTextNode(this.target));el.appendChild(noteNode(doc,this.spec));
      return el;
    }
    ignoreEvent(){return false;}
  }
  const buildDecorations=view=>{
    if(!livePreview(view.state))return Decoration.none;
    const doc=view.state.doc,ranges=view.state.selection.ranges;
    let found;
    if(typeof doc.line==='function'&&Number.isInteger(doc.lines)){
      found=collectDocRangeAnnotations(doc,view.visibleRanges);
    }else{
      const seen=new Map();
      for(const {from,to} of view.visibleRanges){
        const start=doc.lineAt(from).from,end=doc.lineAt(to).to;
        const rawSlice=view.state.sliceDoc(start,end);
        const maskedSlice=rawSlice.split('\n').map(maskVerbatimInLine).join('\n');
        for(const a of findAnnotations(maskedSlice,start,rawSlice))seen.set(a.from,a);
      }
      found=[...seen.values()].sort((x,y)=>x.markFrom-y.markFrom);
    }
    const out=[];
    for(const a of found){
      if(verbatim(view.state,a.markFrom)||verbatim(view.state,a.from))continue;
      if(ranges.some(r=>r.from<=a.to&&r.to>=a.markFrom)){out.push(Decoration.mark({class:'aw-annot-source'}).range(a.from,a.to));continue;}
      out.push(Decoration.replace({widget:new PinnedWidget(a,view.state.sliceDoc(a.targetFrom,a.targetTo))}).range(a.markFrom,a.to));
    }
    return Decoration.set(out,true);
  };
  return ViewPlugin.fromClass(class{
    constructor(view){this.decorations=buildDecorations(view);scheduleClamp(view.dom);}
    update(update){
      // The syntax tree also arrives in steps after a change: code found later is left alone then.
      if(update.docChanged||update.viewportChanged||update.selectionSet||livePreview(update.startState)!==livePreview(update.state)
        ||treeOf(update.startState)!==treeOf(update.state)){
        this.decorations=buildDecorations(update.view);
        scheduleClamp(update.view.dom);
      }else if(update.geometryChanged)scheduleClamp(update.view.dom);
    }
  },{decorations:plugin=>plugin.decorations});
}

// The add / edit dialog: note, live preview, position (3×3 around the text), colour, highlight, line.
class AnnotationModal extends Modal{
  constructor(app,spec,{title,action,onRemove}={},submit){
    super(app);this.spec={...Format.DEFAULTS,...spec};this.title=title;this.action=action;this.onRemove=onRemove;this.submit=submit;this.submitted=false;
  }
  onOpen(){
    const el=this.contentEl,doc=el.ownerDocument;
    this.setTitle(this.title);el.addClass('aw-annot-modal');
    this.modalEl?.addEventListener?.('keydown',event=>{
      if((event.metaKey||event.ctrlKey)&&event.key==='Enter'&&!event.isComposing){event.preventDefault();event.stopPropagation();this.done();}
    });
    let renderPreview=()=>{};
    new Setting(el).setName('笔记').addText(t=>{
      t.setPlaceholder('输入标注…').setValue(this.spec.note||'').onChange(v=>{this.spec.note=v;renderPreview();});
      t.inputEl.maxLength=Format.MAX_NOTE;this.noteInput=t.inputEl;
      t.inputEl.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();event.stopPropagation();this.done();}});
    });
    const preview=el.createDiv({cls:'aw-annot-preview'}),lineEl=preview.createSpan({cls:'aw-annot-preview-line'});
    renderPreview=()=>{
      lineEl.replaceChildren();
      const sample={...this.spec,note:String(this.spec.note||'').trim()||'手写批注预览'};
      const note=noteNode(doc,sample),mark=doc.createElement('mark');
      mark.className=targetClasses(sample,'目标文字').join(' ');tint(mark,sample);
      mark.appendChild(doc.createTextNode('目标文字'));
      mark.appendChild(note);
      lineEl.appendChild(doc.createTextNode('示例前文 '));
      lineEl.appendChild(mark);
      lineEl.appendChild(doc.createTextNode(' 示例后文'));
    };
    const pickers=el.createDiv({cls:'aw-annot-pickers'});
    const group=name=>{const box=pickers.createDiv({cls:'aw-annot-picker'});box.createDiv({cls:'aw-annot-picker-name',text:name});return box;};
    const choose=(buttons,key,value)=>{this.spec[key]=value;for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.value===value));renderPreview();};
    // Position: six pinned directions above and below a centred "文字" chip.
    const compass=group('位置').createDiv({cls:'aw-annot-compass'}),dirs=[];
    for(const id of ['nw','n','ne','center','sw','s','se']){
      if(id==='center'){compass.createSpan({cls:'aw-annot-compass-center',text:'文字'});continue;}
      const d=DIRECTIONS.find(x=>x.id===id),b=compass.createEl('button',{cls:'aw-annot-choice',text:d.arrow,attr:{type:'button','aria-label':d.label}});
      b.dataset.value=id;b.addEventListener('click',()=>choose(dirs,'dir',id));dirs.push(b);
    }
    choose(dirs,'dir',this.spec.dir);
    // Colour: eight named colours and a custom one.
    const swatches=group('颜色').createDiv({cls:'aw-annot-swatches'}),colors=[];
    for(const c of COLORS){
      const b=swatches.createEl('button',{cls:'aw-annot-choice aw-annot-c-'+c.id,attr:{type:'button'}});
      b.createSpan({cls:'aw-annot-dot'});b.createSpan({text:c.label});
      b.dataset.value=c.id;b.addEventListener('click',()=>{this.spec.custom=null;choose(colors,'color',c.id);});colors.push(b);
    }
    const custom=swatches.createEl('label',{cls:'aw-annot-choice aw-annot-custom'});
    const picker=custom.createEl('input',{attr:{type:'color','aria-label':'自定义颜色'}});picker.value=this.spec.custom||'#d0428a';
    custom.createSpan({text:'自定义'});custom.dataset.value='custom';colors.push(custom);
    picker.addEventListener('input',()=>{this.spec.custom=picker.value;choose(colors,'color','custom');});
    choose(colors,'color',this.spec.color);
    new Setting(el).setName('高亮标注目标')
      .addToggle(t=>t.setValue(this.spec.highlight!==false).onChange(v=>{this.spec.highlight=v;renderPreview();}));
    new Setting(el).setName('线条')
      .addDropdown(d=>{for(const l of LINES)d.addOption(l.id,l.label);d.setValue(this.spec.line).onChange(v=>{this.spec.line=v;renderPreview();});});
    const footer=new Setting(el);
    if(typeof this.onRemove==='function'){
      footer.addButton(b=>{
        b.setButtonText('删除标注').onClick(()=>{
          if(this.submitted)return;
          this.submitted=true;
          try{this.onRemove();this.close();}catch(error){this.submitted=false;new Notice(error?.message||'删除标注失败。');}
        });
        b.buttonEl?.classList?.add?.('mod-warning');
      });
    }
    footer.addButton(b=>b.setButtonText('取消').onClick(()=>this.close()))
      .addButton(b=>b.setButtonText(this.action).setCta().onClick(()=>this.done()));
    doc.defaultView?.setTimeout(()=>this.noteInput?.focus(),0);
  }
  done(){
    if(this.submitted)return;
    if(!String(this.spec.note||'').trim()){new Notice('请填写标注内容。');this.noteInput?.focus();return;}
    this.submitted=true;
    try{this.submit(this.spec);this.close();}catch(error){this.submitted=false;new Notice(error?.message||'标注没有写入。');}
  }
  onClose(){this.contentEl.empty();}
}

// Lightweight single-line quick annotation modal: Enter submits immediately with the last chosen style.
class QuickAnnotationModal extends Modal{
  constructor(app,target,spec,submit){
    super(app);this.targetText=target;this.spec={...Format.DEFAULTS,...spec};this.submit=submit;this.submitted=false;
  }
  onOpen(){
    const el=this.contentEl,doc=el.ownerDocument;
    this.setTitle(this.spec.note?'编辑快速标注':'快速标注');
    el.addClass('aw-annot-modal');el.addClass('aw-annot-quick');
    const chip=el.createDiv({cls:'aw-annot-quick-target'});
    chip.createSpan({cls:'aw-annot-quick-quote',text:this.targetText});
    new Setting(el).setClass('aw-annot-quick-field').addText(t=>{
      t.setPlaceholder('输入标注，回车完成…').setValue(this.spec.note||'').onChange(v=>{this.spec.note=v;});
      t.inputEl.maxLength=Format.MAX_NOTE;this.noteInput=t.inputEl;
      t.inputEl.addEventListener('keydown',event=>{
        if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();event.stopPropagation();this.done();}
      });
    });
    new Setting(el)
      .addButton(b=>b.setButtonText('取消').onClick(()=>this.close()))
      .addButton(b=>b.setButtonText(this.spec.note?'保存':'添加').setCta().onClick(()=>this.done()));
    doc.defaultView?.setTimeout(()=>{this.noteInput?.focus();this.noteInput?.select?.();},0);
  }
  done(){
    if(this.submitted)return;
    if(!String(this.spec.note||'').trim()){new Notice('请填写标注内容。');this.noteInput?.focus();return;}
    this.submitted=true;
    try{
      if(this.submit(this.spec)===false){this.submitted=false;new Notice('笔记内容已变化，请重新选中文字后再试。');return;}
      this.close();
    }catch(error){this.submitted=false;new Notice(error?.message||'标注没有写入。');}
  }
  onClose(){this.noteInput=null;this.contentEl.empty();}
}

// Current-note annotation browser: filter, click to jump to line, or copy Markdown summary.
class AnnotationSummaryModal extends Modal{
  constructor(app,{title,items,onJump,onCopy}){
    super(app);this.noteTitle=title;this.items=items;this.onJump=onJump;this.onCopy=onCopy;
  }
  onOpen(){
    const el=this.contentEl;
    this.setTitle(`标注汇总 · ${this.noteTitle}`);el.addClass('aw-annot-modal');
    const head=el.createDiv({cls:'aw-annot-summary-head'});
    const countEl=head.createSpan({cls:'aw-annot-summary-count',text:`共 ${this.items.length} 条标注`});
    let query='';
    const listEl=el.createDiv({cls:'aw-annot-summary-list'});
    const render=()=>{
      listEl.replaceChildren();
      const q=query.trim().toLowerCase();
      const shown=q?this.items.filter(a=>a.target.toLowerCase().includes(q)||a.note.toLowerCase().includes(q)):this.items;
      countEl.textContent=q?`匹配 ${shown.length} / ${this.items.length} 条标注`:`共 ${this.items.length} 条标注`;
      if(!shown.length){
        listEl.createDiv({cls:'aw-annot-summary-empty',text:this.items.length?'没有匹配的标注。':'当前笔记还没有手写标注。'});
        return;
      }
      for(const item of shown){
        const row=listEl.createEl('button',{cls:`aw-annot-summary-item aw-annot-c-${item.color}`,attr:{type:'button'}});
        tint(row,item);
        row.createSpan({cls:'aw-annot-dot'});
        row.createSpan({cls:'aw-annot-summary-target',text:item.target});
        const dirLabel=DIRECTIONS.find(d=>d.id===item.dir)?.label||'右下';
        const lineLabel=item.line!==Format.DEFAULTS.line?` · ${LINES.find(l=>l.id===item.line)?.label||''}`:'';
        row.createSpan({cls:'aw-annot-summary-dir',text:`（${dirLabel}${lineLabel}）`});
        row.createSpan({cls:'aw-annot-summary-note',text:item.note});
        row.createSpan({cls:'aw-annot-summary-line',text:`L${item.lineIndex+1}`});
        row.addEventListener('click',()=>{this.close();this.onJump?.(item);});
      }
    };
    if(this.items.length>3){
      const search=head.createEl('input',{cls:'aw-annot-summary-search',attr:{type:'text',placeholder:'搜索目标或批注…'}});
      search.addEventListener('input',()=>{query=search.value;render();});
      el.ownerDocument.defaultView?.setTimeout(()=>search.focus(),0);
    }
    render();
    const footer=new Setting(el).addButton(b=>b.setButtonText('关闭').onClick(()=>this.close()));
    if(this.items.length){
      footer.addButton(b=>b.setButtonText('复制 Markdown 汇总').setCta().onClick(()=>{this.onCopy?.(el.ownerDocument);this.close();}));
    }
  }
  onClose(){this.contentEl.empty();}
}

// Reset margin layout styling on a Reading-view sizer so narrow widths or inline mode stay spotless.
function restoreMarginSizer(sizer){
  if(!sizer||sizer.closest?.(EMBED_HOST))return;
  sizer.classList?.remove?.('aw-annot-margin-sizer');
  const content=sizer.closest?.('.view-content');
  content?.classList?.remove?.('aw-has-right-margin-annot');
  for(const note of sizer.querySelectorAll?.('.aw-annot.aw-annot-in-margin')||[]){
    note.classList.remove('aw-annot-in-margin','aw-annot-margin-left','aw-annot-margin-right');
    for(const svg of note.querySelectorAll?.('.aw-annot-margin-connector')||[])svg.remove();
    const textEl=note.querySelector?.('.aw-annot-pin .aw-annot-text');
    if(textEl?.style){
      for(const prop of ['left','top','width','transform','visibility'])textEl.style.removeProperty(prop);
    }
  }
}

function makeMarginConnectorEl(doc,noteEl,textEl,markEl,side,lineStyle,sizerRect,textBounds=null){
  const pin=noteEl.querySelector?.('.aw-annot-pin');
  if(!pin)return null;
  const pinRect=pin.getBoundingClientRect(),markRect=markEl.getBoundingClientRect(),textRect=textEl.getBoundingClientRect();
  const from={
    x:(side==='left'?textRect.right+7:textRect.left-7)-pinRect.left,
    y:textRect.top+textRect.height/2-pinRect.top,
  };
  const colLeft=textBounds?textBounds.left:sizerRect?.left;
  const colRight=textBounds?textBounds.right:sizerRect?.right;
  // When neighbouring body text sits between the target and the margin, route down/up in the
  // margin first and then horizontally through the inter-line gap so lines never cut across text.
  const inset=Number.isFinite(colLeft)&&Number.isFinite(colRight)
    ?(side==='left'?markRect.left-colLeft:colRight-markRect.right):0;
  const markMidY=markRect.top+markRect.height/2,textMidY=textRect.top+textRect.height/2;
  const attach=inset>14?(textMidY<markMidY-6?'top':'bottom'):'side';
  const to=attach==='side'
    ?{x:(side==='left'?markRect.left-4:markRect.right+4)-pinRect.left,y:markMidY-pinRect.top}
    :{x:(side==='left'?markRect.left+Math.min(18,markRect.width*0.28):markRect.right-Math.min(18,markRect.width*0.28))-pinRect.left,
      y:(attach==='bottom'?markRect.bottom+2:markRect.top-2)-pinRect.top};
  const gutterX=Number.isFinite(colLeft)&&Number.isFinite(colRight)
    ?(side==='left'?colLeft-8:colRight+8)-pinRect.left:null;
  const geom=buildMarginConnector(side,lineStyle,from,to,attach,gutterX);
  const svg=doc.createElementNS(SVG,'svg');
  svg.setAttribute('class','aw-annot-margin-connector'+(geom.dashed?' is-dashed':''));
  svg.setAttribute('width','1');svg.setAttribute('height','1');
  svg.setAttribute('aria-hidden','true');
  const head=doc.createElementNS(SVG,'path');
  head.setAttribute('d',geom.head);head.setAttribute('class','aw-annot-head');
  svg.appendChild(head);
  for(const d of geom.lines){
    const p=doc.createElementNS(SVG,'path');
    p.setAttribute('d',d);p.setAttribute('class','aw-annot-line');
    svg.appendChild(p);
  }
  return svg;
}

class Annotations extends Component{
  constructor(plugin){
    super();this.plugin=plugin;this.app=plugin.app;
    this.documents=new Map();this.noteMeta=new WeakMap();this.marginStates=new Map();
    this.recall=false;this.lastStyle=null;this.lastMarkdownLeaf=null;this.readingCursor=new WeakMap();
    this.vaultIndex=new Center.VaultAnnotationIndex(f=>this.app.vault.cachedRead(f));
    this.vaultReady=false;this.vaultPromise=null;this.centerTimer=0;this.centerSeq=0;this.viewportSeq=0;this.scrollFrames=new Map();this.stopped=false;
  }
  onload(){
    const attachAll=()=>{
      if(this.stopped)return;
      this.attachDocument(this.app?.workspace?.containerEl?.ownerDocument);
      this.app?.workspace?.iterateAllLeaves?.(leaf=>this.attachDocument(leaf?.view?.containerEl?.ownerDocument));
    };
    attachAll();
    this.app?.workspace?.onLayoutReady?.(attachAll);
    this.registerEvent(this.app.workspace.on('window-open',(_leaf,win)=>this.attachDocument(win?.document)));
    this.registerEvent(this.app.workspace.on('window-close',(_leaf,win)=>{
      const doc=win?.document,owner=this.documents.get(doc);
      if(owner){this.removeChild?.(owner);this.documents.delete(doc);}
      const frame=this.scrollFrames.get(doc);
      if(frame){doc?.defaultView?.cancelAnimationFrame?.(frame);this.scrollFrames.delete(doc);}
    }));
    this.registerEvent(this.app.workspace.on('layout-change',()=>{this.clampAll();this.refreshAllMargins();this.scheduleCenterSync();}));
    this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{
      if(MarkdownView&&leaf?.view instanceof MarkdownView)this.lastMarkdownLeaf=leaf;
      this.scheduleCenterSync(true);
    }));
    this.registerEvent(this.app.workspace.on('file-open',()=>{
      const view=this.activeMarkdownView();
      if(view)this.readingCursor.delete(view);
      this.scheduleCenterSync(true);
    }));
    this.registerEvent(this.app.workspace.on('editor-change',()=>this.scheduleCenterSync()));
    const vault=this.app?.vault;
    const indexing=()=>Boolean(this.vaultReady||this.vaultPromise);
    if(typeof vault?.on==='function'){
      this.registerEvent(vault.on('create',file=>{if(this.isMdFile(file)&&indexing())void this.updateVaultFile(file);}));
      this.registerEvent(vault.on('modify',file=>{if(this.isMdFile(file)){if(indexing())void this.updateVaultFile(file);this.scheduleCenterSync();}}));
      this.registerEvent(vault.on('delete',file=>{if(file?.path&&indexing()){this.vaultIndex.remove(file.path);this.pushVaultToCenters();}}));
      this.registerEvent(vault.on('rename',(file,oldPath)=>{
        if(indexing()){
          if(this.isMdFile(file)){
            if(this.vaultIndex.files.has(oldPath))this.vaultIndex.rename(oldPath,file);
            else{this.vaultIndex.remove(oldPath);void this.updateVaultFile(file);}
          }else this.vaultIndex.remove(oldPath);
          this.pushVaultToCenters();
        }
        this.scheduleCenterSync(true);
      }));
    }
    this.plugin.registerView?.(Center.CENTER_VIEW,leaf=>new Center.AnnotationCenterView(leaf,this));
    this.plugin.addRibbonIcon?.(Center.CENTER_ICON,'打开'+Center.CENTER_NAME,()=>void this.openCenter());
    this.plugin.registerMarkdownPostProcessor((el,ctx)=>this.process(el,ctx));
    this.plugin.registerEditorExtension(editorExtension());
    this.registerEvent(this.app.workspace.on('editor-menu',(menu,editor)=>this.menu(menu,editor)));
    this.plugin.addCommand?.({
      id:'annotate-selection',name:'添加或编辑标注',
      editorCallback:editor=>{
        const at=this.annotationAt(editor);
        if(at)this.edit(editor,at);
        else if(editor.getSelection().trim())this.add(editor);
        else new Notice('请先选中一段文字，或把光标放在已有标注上。');
      },
    });
    this.plugin.addCommand?.({
      id:'quick-annotate',name:'快速标注',
      editorCallback:editor=>this.quickAdd(editor),
    });
    this.plugin.addCommand?.({id:'prev-annotation',name:'跳到上一条标注',callback:()=>void this.navigateAdjacent('prev')});
    this.plugin.addCommand?.({id:'next-annotation',name:'跳到下一条标注',callback:()=>void this.navigateAdjacent('next')});
    this.plugin.addCommand?.({id:'open-annotation-center',name:'打开'+Center.CENTER_NAME,callback:()=>void this.openCenter()});
    this.plugin.addCommand?.({id:'toggle-annotation-recall',name:'切换标注自测遮罩',callback:()=>this.toggleRecall()});
    this.plugin.addCommand?.({id:'open-annotation-summary',name:'查看与复制当前笔记标注',callback:()=>void this.openSummary()});
  }
  onunload(){
    this.stopped=true;
    this.recall=false;this.documents.clear();
    clearTimeout(this.centerTimer);this.centerTimer=0;
    for(const [doc,frame] of this.scrollFrames)doc?.defaultView?.cancelAnimationFrame?.(frame);
    this.scrollFrames.clear();
    for(const [sizer,st] of this.marginStates){
      st.observer?.disconnect?.();
      if(st.frame)sizer.ownerDocument?.defaultView?.cancelAnimationFrame?.(st.frame);
      restoreMarginSizer(sizer);
    }
    this.marginStates.clear();
  }
  isMdFile(file){return Boolean(file?.path&&(TFile?file instanceof TFile:true)&&String(file.extension||file.path.split('.').pop()).toLowerCase()==='md');}
  layoutMode(){
    const v=this.plugin.data?.settings?.annotLayout;
    return Core.ANNOT_LAYOUTS.some(x=>x.id===v)?v:'smart';
  }
  marginWidth(){
    const n=this.plugin.data?.settings?.annotMarginWidth;
    return Number.isInteger(n)?Math.min(Core.ANNOT_MARGIN_MAX,Math.max(Core.ANNOT_MARGIN_MIN,n)):190;
  }
  attachDocument(doc){
    if(!doc||typeof doc.addEventListener!=='function'||this.documents.has(doc))return;
    const owner=this.addChild?.(new Component())??new Component();
    this.documents.set(doc,owner);
    owner.registerDomEvent?.(doc,'click',event=>this.onReadingClick(event));
    owner.registerDomEvent?.(doc,'dblclick',event=>this.onReadingDblClick(event));
    owner.registerDomEvent?.(doc,'keydown',event=>this.onReadingKey(event));
    owner.registerDomEvent?.(doc,'scroll',()=>this.scheduleViewportSync(doc),{capture:true});
    if(doc.defaultView)owner.registerDomEvent?.(doc.defaultView,'resize',()=>{this.clampAll();this.refreshAllMargins();});
  }
  clampAll(){
    this.app?.workspace?.iterateAllLeaves?.(leaf=>{
      const el=leaf?.view?.contentEl;
      if(el)scheduleClamp(el);
    });
  }
  scheduleMargin(root){
    if(!root||typeof root.getBoundingClientRect!=='function'||root.closest?.(EMBED_HOST))return;
    const findSizer=()=>root.matches?.('.markdown-preview-sizer')?root:root.closest?.('.markdown-preview-sizer')??null;
    const sizer=findSizer();
    if(!sizer){
      root.ownerDocument?.defaultView?.requestAnimationFrame?.(()=>{
        const attached=findSizer();
        if(attached&&!attached.closest?.(EMBED_HOST))this.scheduleMarginSizer(attached);
      });
      return;
    }
    if(sizer.closest?.(EMBED_HOST))return;
    this.scheduleMarginSizer(sizer);
  }
  scheduleMarginSizer(sizer){
    if(!sizer?.isConnected||sizer.closest?.(EMBED_HOST))return;
    let st=this.marginStates.get(sizer);
    if(!st){
      const view=sizer.closest?.('.markdown-preview-view');
      const RO=sizer.ownerDocument?.defaultView?.ResizeObserver;
      const observer=RO?new RO(()=>this.scheduleMarginSizer(sizer)):null;
      observer?.observe(sizer);
      if(view)observer?.observe(view);
      st={frame:0,observer};
      this.marginStates.set(sizer,st);
    }
    if(st.frame)return;
    const win=sizer.ownerDocument?.defaultView;
    const run=()=>{
      st.frame=0;
      if(!sizer.isConnected){st.observer?.disconnect?.();this.marginStates.delete(sizer);return;}
      this.layoutMarginSizer(sizer);
    };
    if(typeof win?.requestAnimationFrame==='function')st.frame=win.requestAnimationFrame(run);
    else run();
  }
  refreshAllMargins(){
    for(const [sizer,st] of [...this.marginStates]){
      if(!sizer.isConnected){st.observer?.disconnect?.();this.marginStates.delete(sizer);continue;}
      this.scheduleMarginSizer(sizer);
    }
    this.app?.workspace?.iterateAllLeaves?.(leaf=>{
      const sizer=leaf?.view?.contentEl?.querySelector?.('.markdown-reading-view .markdown-preview-sizer');
      if(sizer)this.scheduleMarginSizer(sizer);
    });
  }
  layoutMarginSizer(sizer){
    if(!sizer||sizer.closest?.(EMBED_HOST))return;
    const doc=sizer.ownerDocument,view=sizer.closest?.('.markdown-preview-view'),content=sizer.closest?.('.view-content');
    const mode=this.layoutMode(),marginW=this.marginWidth();
    restoreMarginSizer(sizer);
    if(!view||mode==='inline'||doc?.body?.classList?.contains?.('is-mobile')){
      scheduleClamp(sizer);
      return;
    }
    const notes=[...(sizer.querySelectorAll?.('.aw-annot')||[])];
    if(!notes.length)return;
    const sizerRect=sizer.getBoundingClientRect(),viewRect=view.getBoundingClientRect();
    if(!(sizerRect.width>40&&viewRect.width>40))return;
    const isRtl=Boolean(doc?.body?.classList?.contains?.('mod-rtl'));
    const ruler=content?.querySelector?.('.aw-ruler:not(.is-idle)');
    const rulerRail=ruler&&ruler.getBoundingClientRect().width>0?RULER_CLEARANCE:0;
    const required=marginW+MARGIN_MIN_EXTRA;
    const avail={
      left:sizerRect.left-viewRect.left>=required+(isRtl?rulerRail:0),
      right:viewRect.right-sizerRect.right>=required+(isRtl?0:rulerRail),
    };
    if(!avail.left&&!avail.right){scheduleClamp(sizer);return;}

    // Pass 1: choose eligible notes (skipping callouts/tables/embeds that clip overflow) and enter margin
    // mode together so every collapsed .aw-annot-room spacer settles before measuring final Y.
    const counts={left:0,right:0},selected=[];
    for(let i=0;i<notes.length;i++){
      const noteEl=notes[i],markEl=noteEl.closest?.('.aw-annot-target'),textEl=noteEl.querySelector?.('.aw-annot-pin .aw-annot-text');
      if(!markEl||!textEl||markEl.closest?.('.callout, table, .el-table, .table-wrapper, .markdown-embed, .inline-embed'))continue;
      const meta=this.noteMeta.get(noteEl);
      const dir=meta?.spec?.dir||(noteEl.className.match(/aw-annot-(nw|n|ne|sw|s|se)\b/)||[])[1]||'se';
      const lineStyle=meta?.spec?.line||(noteEl.className.match(/aw-annot-(double|dashed|solid|wavy|spiral)\b/)||[])[1]||'double';
      const targetRect=markEl.getBoundingClientRect();
      const side=chooseMarginSide(dir,mode,avail,counts,targetRect,sizerRect);
      if(!side)continue;
      counts[side]++;
      noteEl.classList.add('aw-annot-in-margin','aw-annot-margin-'+side);
      textEl.style.width=`${marginW}px`;
      textEl.style.left='0px';textEl.style.top='0px';
      textEl.style.transform='none';textEl.style.visibility='hidden';
      selected.push({id:i,noteEl,markEl,textEl,side,lineStyle});
    }
    if(!selected.length){scheduleClamp(sizer);return;}

    sizer.classList.add('aw-annot-margin-sizer');
    // Pass 2: measure true post-collapse target & text boxes, distribute without overlap, then draw connectors.
    const postSizerRect=sizer.getBoundingClientRect();
    const cs=doc?.defaultView?.getComputedStyle?.(sizer);
    const textBounds={
      left:postSizerRect.left+(parseFloat(cs?.paddingLeft)||0),
      right:postSizerRect.right-(parseFloat(cs?.paddingRight)||0),
    };
    const buckets={left:[],right:[]};
    for(const c of selected){
      const targetRect=c.markEl.getBoundingClientRect();
      const height=Math.max(20,Math.ceil(c.textEl.getBoundingClientRect().height||c.textEl.scrollHeight||22));
      const x=c.side==='left'?-marginW-MARGIN_CONNECTOR_GAP:postSizerRect.width+MARGIN_CONNECTOR_GAP;
      const targetY=targetRect.top-postSizerRect.top+targetRect.height/2;
      buckets[c.side].push({...c,x,height,desiredY:targetY-height/2});
    }
    content?.classList?.toggle?.('aw-has-right-margin-annot',buckets[isRtl?'left':'right'].length>0);
    const docHeight=Math.max(sizer.scrollHeight||0,Math.ceil(postSizerRect.height));
    for(const side of ['left','right']){
      if(!buckets[side].length)continue;
      const positioned=distributeMarginNotes(buckets[side],docHeight,MARGIN_GAP);
      for(const p of positioned){
        const pin=p.noteEl.querySelector?.('.aw-annot-pin');
        if(!pin)continue;
        const pinRect=pin.getBoundingClientRect();
        const pinX=pinRect.left-postSizerRect.left,pinY=pinRect.top-postSizerRect.top;
        p.textEl.style.left=`${Math.round(p.x-pinX)}px`;
        p.textEl.style.top=`${Math.round(p.y-pinY)}px`;
        p.textEl.style.visibility='visible';
      }
      // Second check against live DOM heights so wrapped fonts never touch.
      let prevBottom=-Infinity;
      for(const p of [...positioned].sort((a,b)=>a.textEl.getBoundingClientRect().top-b.textEl.getBoundingClientRect().top)){
        let r=p.textEl.getBoundingClientRect();
        if(r.top<prevBottom+MARGIN_GAP){
          const cur=parseFloat(p.textEl.style.top)||0;
          p.textEl.style.top=`${Math.round(cur+prevBottom+MARGIN_GAP-r.top)}px`;
          r=p.textEl.getBoundingClientRect();
        }
        prevBottom=r.bottom;
      }
      for(const p of positioned){
        const pin=p.noteEl.querySelector?.('.aw-annot-pin');
        const svg=makeMarginConnectorEl(doc,p.noteEl,p.textEl,p.markEl,side,p.lineStyle,postSizerRect,textBounds);
        if(pin&&svg)pin.appendChild(svg);
      }
    }
    scheduleClamp(sizer);
  }
  rememberStyle(spec){
    const next={};
    for(const k of STYLE_KEYS)if(spec[k]!==undefined)next[k]=spec[k];
    this.lastStyle=next;
  }
  // Reading view: Obsidian renders ==text== as <mark>; the {note} immediately follows it,
  // either in a single text node or across inline rendered nodes (<code>, <em>, MathJax, etc.).
  consumeReadingAnnotation(mark,doc){
    const first=mark.nextSibling;
    if(!first||first.nodeType!==3)return null;
    const headText=String(first.textContent||'');
    if(!headText.startsWith('{'))return null;
    const direct=parseAnnotation(headText);
    if(direct){first.textContent=direct.rest;return {found:direct,nodes:null};}
    if(headText.slice(1).includes('{')||headText.includes('}')||headText.includes('\n'))return null;
    const BLOCK=/^(?:BR|MARK|DIV|P|UL|OL|LI|PRE|BLOCKQUOTE|TABLE|HR|H[1-6])$/;
    const pieces=[{node:first,text:headText,isText:true}];
    let total=headText.length,closeNode=null,closeIdx=-1;
    for(let cur=first.nextSibling;cur&&total<=160;cur=cur.nextSibling){
      if(cur.nodeType===3){
        const t=String(cur.textContent||'');
        const idx=t.indexOf('}');
        const badBrace=t.indexOf('{'),badNl=t.indexOf('\n');
        if(idx>=0){
          if((badBrace>=0&&badBrace<idx)||(badNl>=0&&badNl<idx))return null;
          closeNode=cur;closeIdx=idx;
          pieces.push({node:cur,text:t.slice(0,idx+1),isText:true});
          total+=idx+1;
          break;
        }
        if(badBrace>=0||badNl>=0)return null;
        pieces.push({node:cur,text:t,isText:true});
        total+=t.length;
      }else if(cur.nodeType===1){
        if(BLOCK.test(String(cur.tagName||'').toUpperCase()))return null;
        const t=readingNodeText(cur);
        if(t.includes('{')||t.includes('}')||t.includes('\n'))return null;
        pieces.push({node:cur,text:t,isText:false});
        total+=t.length;
      }else return null;
    }
    if(!closeNode)return null;
    // Options "|options}" can only live in the trailing plain text node; pipes inside inline
    // elements like <code>a|红</code> belong to the note text itself.
    const lastPiece=pieces[pieces.length-1];
    const firstBody=pieces[0].text.slice(1);
    const middleText=pieces.slice(1,-1).map(p=>p.text).join('');
    const lastTail=lastPiece.text.slice(0,-1);
    const {notePart:tailNotePart,spec}=splitBodyOptions(lastTail);
    const noteText=(firstBody+middleText+tailNotePart).replace(/\\\|/g,'|').trim();
    if(!noteText||noteText.length>MAX_NOTE)return null;
    const found={...spec,note:noteText};
    const rest=String(closeNode.textContent||'').slice(closeIdx+1);
    let nodes=null;
    if(typeof doc?.createDocumentFragment==='function'){
      nodes=doc.createDocumentFragment();
      const headKeep=firstBody.replace(/^\s+/,'').replace(/\\\|/g,'|');
      if(headKeep)nodes.appendChild(doc.createTextNode(headKeep));
      pieces[0].node.remove?.();
      for(let i=1;i<pieces.length-1;i++)nodes.appendChild(pieces[i].node);
      const tailKeep=tailNotePart.replace(/\\\|/g,'|').replace(/\s+$/,'');
      if(tailKeep)nodes.appendChild(doc.createTextNode(tailKeep));
      if(rest)closeNode.textContent=rest;
      else closeNode.remove?.();
    }else{
      for(let i=0;i<pieces.length-1;i++)pieces[i].node.remove?.();
      if(rest)closeNode.textContent=rest;
      else closeNode.remove?.();
    }
    return {found,nodes};
  }
  process(el,ctx){
    const counts=new Map(),metas=[];
    for(const mark of el.querySelectorAll('mark')){
      const consumed=this.consumeReadingAnnotation(mark,el.ownerDocument);
      if(!consumed)continue;
      const {found,nodes}=consumed;
      const targetText=readingNodeText(mark);
      for(const name of targetClasses(found,targetText))mark.classList.add(name);
      tint(mark,found);
      const note=noteNode(el.ownerDocument,found);
      const holder=note.children[1];
      const textEl=note.querySelector?.('.aw-annot-text')??[...(holder?.children||[])].find(c=>c.className==='aw-annot-text');
      if(nodes&&textEl?.replaceChildren)textEl.replaceChildren(nodes);
      if(ctx){
        textEl?.setAttribute?.('tabindex','0');
        textEl?.setAttribute?.('role','button');
        const key=`${targetText}\0${formatAnnotation(found)}`,ordinal=counts.get(key)||0;
        counts.set(key,ordinal+1);
        const meta={el,ctx,target:targetText,spec:{...found},ordinal,sectionIndex:metas.length,sectionTotal:0};
        metas.push(meta);
        this.noteMeta.set(note,meta);
      }
      mark.appendChild(note);
    }
    for(const m of metas)m.sectionTotal=metas.length;
    scheduleClamp(el);
    this.scheduleMargin(el);
  }
  // Center views & cross-vault index coordination.
  centerViews(){
    return (this.app?.workspace?.getLeavesOfType?.(Center.CENTER_VIEW)||[])
      .map(l=>l.view).filter(v=>v instanceof Center.AnnotationCenterView);
  }
  async openCenter(){
    try{
      const ws=this.app.workspace;
      let leaf=ws.getLeavesOfType(Center.CENTER_VIEW)[0];
      if(!leaf){leaf=ws.getRightLeaf(false);if(!leaf)return;await leaf.setViewState({type:Center.CENTER_VIEW,active:true});}
      await ws.revealLeaf(leaf);
    }catch(error){new Notice('标注中心打开失败，请尝试重新启用插件。');console.error(error);}
  }
  onCenterOpened(view){
    void this.syncCenterCurrent(view);
    if(view.scope==='vault')void this.ensureVaultIndex();
  }
  scheduleCenterSync(immediate=false){
    if(!this.centerViews().length)return;
    clearTimeout(this.centerTimer);
    if(immediate){this.centerTimer=0;void this.syncCenterCurrent();return;}
    this.centerTimer=setTimeout(()=>{this.centerTimer=0;void this.syncCenterCurrent();},180);
  }
  async syncCenterCurrent(onlyView=null){
    const targets=onlyView?[onlyView]:this.centerViews();
    if(!targets.length)return;
    const seq=++this.centerSeq;
    const view=this.activeMarkdownView(),file=view?.file;
    if(!view||!file){
      for(const c of targets){c.setCurrent(null,[]);c.setActive(null,null);}
      return;
    }
    const expectedPath=file.path;
    const raw=view.getMode?.()==='source'&&view.editor?view.editor.getValue():await this.app.vault.cachedRead(file);
    if(seq!==this.centerSeq||this.activeMarkdownView()!==view||view.file?.path!==expectedPath)return;
    const items=collectNoteAnnotations(raw);
    const meta={path:expectedPath,basename:file.basename||expectedPath.split('/').pop().replace(/\.md$/i,'')};
    for(const c of targets)c.setCurrent(meta,items);
    this.syncViewportActive(view,items);
  }
  async ensureVaultIndex(){
    if(this.vaultReady){this.pushVaultToCenters(false);return;}
    if(!this.vaultPromise){
      this.pushVaultToCenters(true);
      const files=typeof this.app?.vault?.getMarkdownFiles==='function'?this.app.vault.getMarkdownFiles():[];
      this.vaultPromise=this.vaultIndex.rebuild(files).then(()=>{this.vaultReady=true;}).finally(()=>{this.vaultPromise=null;this.pushVaultToCenters(false);});
    }
    await this.vaultPromise;
  }
  async updateVaultFile(file,source){
    try{await this.vaultIndex.update(file,source);}catch{return;}
    this.pushVaultToCenters(false);
  }
  pushVaultToCenters(loading=false){
    const entries=this.vaultIndex.entries();
    for(const c of this.centerViews())c.setVault(entries,loading);
  }
  scheduleViewportSync(doc){
    if(!this.centerViews().length||!doc||this.scrollFrames.has(doc))return;
    const win=doc.defaultView;
    const run=()=>{
      this.scrollFrames.delete(doc);
      const view=this.activeMarkdownView();
      if(view&&view.contentEl?.ownerDocument===doc)void this.syncViewportActive(view);
    };
    if(typeof win?.requestAnimationFrame==='function')this.scrollFrames.set(doc,win.requestAnimationFrame(run));
    else run();
  }
  ownReadingMarks(root,selector='.aw-annot-target'){
    if(!root)return [];
    return [...(root.querySelectorAll?.(selector)||[])].filter(m=>{
      if(typeof m.closest!=='function')return true;
      const host=m.closest('.markdown-embed,.inline-embed,.hover-popover');
      return !host||(typeof root.contains==='function'&&!root.contains(host));
    });
  }
  async syncViewportActive(view,knownItems){
    const centers=this.centerViews();
    if(!centers.length||!view?.file)return;
    const seq=++this.viewportSeq,path=view.file.path;
    const items=knownItems??collectNoteAnnotations(view.getMode?.()==='source'&&view.editor?view.editor.getValue():await this.app.vault.cachedRead(view.file));
    if(seq!==this.viewportSeq||this.activeMarkdownView()!==view||view.file?.path!==path)return;
    if(!items.length){for(const c of centers)c.setActive(null,null);return;}
    let active=null;
    if(view.getMode?.()==='source'&&view.editor){
      const cur=view.editor.getCursor();
      active=items.find(a=>a.lineIndex===cur.line&&a.markFrom<=cur.ch&&cur.ch<=a.to)
        ||items.reduce((best,a)=>!best||Math.abs(a.lineIndex-cur.line)<Math.abs(best.lineIndex-cur.line)?a:best,null);
    }else{
      const preview=view.contentEl?.querySelector?.('.markdown-reading-view .markdown-preview-view');
      if(preview){
        const marks=this.ownReadingMarks(preview);
        const vr=preview.getBoundingClientRect();
        const idx=findClosestVisibleIndex(marks.map(m=>m.getBoundingClientRect()),vr.top,vr.bottom>vr.top?vr.bottom:vr.top+preview.clientHeight);
        if(idx>=0)active=this.matchReadingItem(marks[idx],items,marks.length===items.length?idx:-1);
      }
    }
    for(const c of centers)c.setActive(active?path:null,active||null);
  }
  matchReadingItem(markEl,items,fallbackIdx=-1){
    const noteEl=markEl?.querySelector?.('.aw-annot'),meta=noteEl&&this.noteMeta.get(noteEl);
    const info=meta?.ctx?.getSectionInfo?.(meta.el);
    if(meta&&info){
      const secAll=items.filter(a=>a.lineIndex>=info.lineStart&&a.lineIndex<=info.lineEnd);
      const inSec=secAll.filter(a=>matchesTarget(a.target,meta.target)&&matchesSpec(a,meta.spec));
      if(inSec[meta.ordinal])return inSec[meta.ordinal];
      if(inSec.length===1)return inSec[0];
      if(Number.isInteger(meta.sectionIndex)&&meta.sectionTotal===secAll.length&&meta.sectionIndex>=0&&meta.sectionIndex<secAll.length){
        const cand=secAll[meta.sectionIndex];
        if(cand&&Format.sameStyle(cand,meta.spec)&&(matchesTarget(cand.target,meta.target)||cand.target.includes('$')))return cand;
      }
      const styleHits=secAll.filter(a=>Format.sameStyle(a,meta.spec)&&(matchesTarget(a.target,meta.target)||a.target.includes('$'))&&(matchesSpec(a,meta.spec)||a.note.includes('$')));
      if(styleHits.length===1)return styleHits[0];
    }
    return fallbackIdx>=0?items[fallbackIdx]||null:null;
  }
  pulseTarget(el){
    if(!el?.classList)return;
    el.classList.remove('aw-annot-jump-flash');
    void el.offsetWidth;
    el.classList.add('aw-annot-jump-flash');
    el.ownerDocument?.defaultView?.setTimeout?.(()=>el.classList.remove('aw-annot-jump-flash'),FLASH_MS);
  }
  async openLeafForPath(filePath,line=null){
    const leaves=this.app?.workspace?.getLeavesOfType?.('markdown')||[];
    const active=this.activeMarkdownLeaf();
    const realActive=active&&(!leaves.length||leaves.includes(active))?active:null;
    if(!filePath)return realActive||leaves[0]||null;
    let leaf=realActive?.view?.file?.path===filePath?realActive:leaves.find(l=>l.view?.file?.path===filePath);
    if(!leaf){
      const file=this.app?.vault?.getAbstractFileByPath?.(filePath);
      if(!file)return null;
      leaf=this.app.workspace.getLeaf('tab');
      const state={active:true};
      if(Number.isInteger(line))state.eState={line};
      await leaf.openFile(file,state);
    }
    return leaf;
  }
  async jumpToAnnotation(filePath,item){
    if(!item)return false;
    const leaf=await this.openLeafForPath(filePath,item.lineIndex);
    const view=leaf?.view;
    if(!leaf||!view)return false;
    this.app?.workspace?.setActiveLeaf?.(leaf,{focus:true});
    void this.app?.workspace?.revealLeaf?.(leaf);
    if(view.getMode?.()==='source'&&view.editor){
      const pos={line:item.lineIndex,ch:item.markFrom},end={line:item.lineIndex,ch:item.to};
      view.editor.setCursor(pos);
      view.editor.scrollIntoView?.({from:pos,to:end},true);
      view.editor.focus?.();
    }else{
      const readingRoot=view.contentEl?.querySelector?.('.markdown-reading-view')||view.contentEl;
      const marks=this.ownReadingMarks(readingRoot,readingRoot===view.contentEl?'.markdown-reading-view .aw-annot-target':'.aw-annot-target');
      const secMarks=[];
      const matching=marks.filter(m=>{
        const noteEl=m.querySelector?.('.aw-annot'),meta=noteEl&&this.noteMeta.get(noteEl);
        const info=meta?.ctx?.getSectionInfo?.(meta.el);
        if(!meta||!info||item.lineIndex<info.lineStart||item.lineIndex>info.lineEnd)return false;
        secMarks.push({m,meta,info});
        return matchesTarget(item.target,meta.target)&&matchesSpec(item,meta.spec);
      });
      let hit=matching[0]||null;
      if(matching.length>1){
        const firstMeta=this.noteMeta.get(matching[0].querySelector?.('.aw-annot'));
        const info=firstMeta?.ctx?.getSectionInfo?.(firstMeta.el);
        const secItems=info?.text?collectNoteAnnotations(info.text).filter(a=>a.lineIndex>=info.lineStart&&a.lineIndex<=info.lineEnd&&matchesTarget(a.target,firstMeta.target)&&matchesSpec(a,item)):[];
        const ord=secItems.findIndex(a=>a.docFrom===item.docFrom||(a.lineIndex===item.lineIndex&&a.markFrom===item.markFrom));
        if(ord>=0)hit=matching.find(m=>this.noteMeta.get(m.querySelector?.('.aw-annot'))?.ordinal===ord)||matching[ord]||hit;
      }else if(!hit&&secMarks.length){
        const info=secMarks[0].info;
        const secItems=info?.text?collectNoteAnnotations(info.text).filter(a=>a.lineIndex>=info.lineStart&&a.lineIndex<=info.lineEnd):[];
        const idx=secItems.findIndex(a=>a.docFrom===item.docFrom||(a.lineIndex===item.lineIndex&&a.markFrom===item.markFrom));
        if(idx>=0){
          const byIdx=secMarks.find(({meta})=>meta.sectionIndex===idx&&meta.sectionTotal===secItems.length&&Format.sameStyle(item,meta.spec)&&(matchesTarget(item.target,meta.target)||item.target.includes('$')));
          if(byIdx)hit=byIdx.m;
        }
        if(!hit){
          const styleMatches=secMarks.filter(({meta})=>Format.sameStyle(item,meta.spec)&&(matchesTarget(item.target,meta.target)||item.target.includes('$'))&&(matchesSpec(item,meta.spec)||item.note.includes('$')));
          if(styleMatches.length===1)hit=styleMatches[0].m;
        }
      }
      const visibleHit=hit&&(typeof hit.getClientRects!=='function'||hit.getClientRects().length>0)?hit:null;
      if(visibleHit&&typeof visibleHit.scrollIntoView==='function'){
        visibleHit.scrollIntoView({block:'center'});
        this.pulseTarget(visibleHit);
      }else{
        const renderer=view.previewMode?.renderer;
        if(typeof renderer?.applyScrollDelayed==='function')renderer.applyScrollDelayed(item.lineIndex,{center:true,highlight:true});
        else if(typeof renderer?.applyScroll==='function')renderer.applyScroll(item.lineIndex,{center:true,highlight:true});
        else view.currentMode?.applyScroll?.(item.lineIndex,{center:true,highlight:true});
      }
      this.readingCursor.set(view,{filePath:view.file?.path||filePath,lineIndex:item.lineIndex,ch:item.markFrom});
    }
    for(const c of this.centerViews())c.setActive(view.file?.path||filePath,item);
    return true;
  }
  async navigateAdjacent(direction){
    const view=this.activeMarkdownView(),file=view?.file;
    if(!view||!file){new Notice('请先打开一篇 Markdown 笔记。');return null;}
    const editing=view.getMode?.()==='source'&&Boolean(view.editor);
    const raw=editing?view.editor.getValue():await this.app.vault.cachedRead(file);
    const items=collectNoteAnnotations(raw);
    if(!items.length){new Notice('当前笔记还没有手写标注。');return null;}
    let anchorLine=0,anchorCh=-1;
    if(editing){
      const cur=view.editor.getCursor();
      anchorLine=cur.line;anchorCh=cur.ch;
    }else{
      const tracked=this.readingCursor.get(view);
      if(tracked&&tracked.filePath===file.path){anchorLine=tracked.lineIndex;anchorCh=tracked.ch;}
      else{
        const preview=view.contentEl?.querySelector?.('.markdown-reading-view .markdown-preview-view');
        const marks=this.ownReadingMarks(preview);
        const vr=preview?.getBoundingClientRect?.();
        const idx=vr?findClosestVisibleIndex(marks.map(m=>m.getBoundingClientRect()),vr.top,vr.bottom>vr.top?vr.bottom:vr.top+preview.clientHeight):-1;
        const curItem=idx>=0?this.matchReadingItem(marks[idx],items,marks.length===items.length?idx:-1):null;
        if(curItem){anchorLine=curItem.lineIndex;anchorCh=curItem.markFrom;}
        else{anchorLine=direction==='prev'?Infinity:-1;anchorCh=0;}
      }
    }
    const target=findAdjacentAnnotation(items,anchorLine,anchorCh,direction);
    if(target)await this.jumpToAnnotation(file.path,target);
    return target;
  }
  async copyText(text,msg,doc=null){
    const clip=doc?.defaultView?.navigator?.clipboard
      ??globalThis.activeWindow?.navigator?.clipboard
      ??this.app?.workspace?.activeLeaf?.view?.containerEl?.ownerDocument?.defaultView?.navigator?.clipboard
      ??this.app?.workspace?.containerEl?.ownerDocument?.defaultView?.navigator?.clipboard
      ??globalThis.navigator?.clipboard;
    if(!clip?.writeText){new Notice('当前环境不支持剪贴板写入。');return false;}
    try{await clip.writeText(text);if(msg)new Notice(msg);return true;}
    catch{new Notice('复制失败。');return false;}
  }
  async rewriteNoteItem(filePath,item,replacement){
    const leaves=(this.app?.workspace?.getLeavesOfType?.('markdown')||[]).filter(l=>l.view?.file?.path===filePath);
    const leaf=leaves.find(l=>l.view?.getMode?.()==='source'&&l.view.editor)||leaves[0];
    if(leaf?.view?.getMode?.()==='source'&&leaf.view.editor){
      try{
        const ed=leaf.view.editor,raw=ed.getValue();
        const match=findNoteAnnotationMatch(raw,item);
        const fromPos=ed.offsetToPos?ed.offsetToPos(match.braceStart):{line:match.hit.lineIndex,ch:match.hit.from};
        const toPos=ed.offsetToPos?ed.offsetToPos(match.docTo):{line:match.hit.lineIndex,ch:match.hit.to};
        const lineText=typeof ed.getLine==='function'?ed.getLine(match.hit.lineIndex):'';
        const adapted=adaptReplacementForLine(lineText,replacement);
        if(typeof ed.replaceRange==='function'&&raw.slice(match.braceStart,match.docTo)!==adapted){
          ed.replaceRange(adapted,fromPos,toPos);
        }
        if(this.vaultReady&&leaf.view.file)void this.updateVaultFile(leaf.view.file,ed.getValue());
        this.scheduleCenterSync(true);
        return true;
      }catch(error){new Notice(error?.message||'修改标注失败。');return false;}
    }
    const file=filePath?this.app?.vault?.getAbstractFileByPath?.(filePath):null;
    if(!file){new Notice('找不到这条标注所在的笔记。');return false;}
    try{
      await this.app.vault.process(file,data=>replaceNoteAnnotation(data,item,replacement));
      if(this.vaultReady)void this.updateVaultFile(file);
      this.scheduleCenterSync(true);
      return true;
    }catch(error){new Notice(error?.message||'修改标注失败。');return false;}
  }
  async handleCenterAction(action,{filePath,item,doc=null}){
    if(!item)return;
    if(action==='copy'){await this.copyText(`${item.target} — ${item.note}`,'已复制标注内容。',doc);return;}
    if(action==='remove'){await this.rewriteNoteItem(filePath,item,'');return;}
    if(action==='toggle-highlight'){
      await this.rewriteNoteItem(filePath,item,formatAnnotation({...item,highlight:item.highlight===false}));
      return;
    }
    if(action==='edit'){
      this.openModal(item,{
        title:'编辑标注',action:'保存',
        onRemove:()=>void this.rewriteNoteItem(filePath,item,''),
      },spec=>{
        this.rememberStyle(spec);
        void this.rewriteNoteItem(filePath,item,formatAnnotation(spec));
      });
    }
  }
  readingTextOf(target){
    return target?.closest?.('.markdown-reading-view .aw-annot .aw-annot-text')??null;
  }
  toggleMask(textEl){
    if(!textEl?.classList)return;
    if(this.recall){textEl.classList.toggle('is-revealed');textEl.classList.remove?.('is-masked');}
    else{textEl.classList.toggle('is-masked');textEl.classList.remove?.('is-revealed');}
  }
  toggleRecall(){
    this.recall=!this.recall;
    for(const doc of this.documents.keys()){
      for(const el of doc.querySelectorAll?.('.aw-annot-text.is-masked,.aw-annot-text.is-revealed')||[]){
        el.classList.remove('is-masked','is-revealed');
      }
    }
    this.plugin.applyAppearanceEverywhere?.();
    new Notice(this.recall?'已开启标注自测遮罩：阅读视图中点击标注可显隐核对，双击可编辑。':'已关闭标注自测遮罩。');
    return this.recall;
  }
  onReadingClick(event){
    const textEl=this.readingTextOf(event.target);
    if(!textEl)return;
    event.preventDefault();event.stopPropagation();
    if(event.detail===1){
      textEl._awPre={masked:textEl.classList.contains('is-masked'),revealed:textEl.classList.contains('is-revealed')};
      this.toggleMask(textEl);
    }
  }
  onReadingDblClick(event){
    const textEl=this.readingTextOf(event.target);
    if(!textEl)return;
    event.preventDefault();event.stopPropagation();
    textEl.ownerDocument?.defaultView?.getSelection?.()?.removeAllRanges?.();
    if(textEl._awPre){
      textEl.classList.toggle('is-masked',textEl._awPre.masked);
      textEl.classList.toggle('is-revealed',textEl._awPre.revealed);
    }
    const note=textEl.closest?.('.aw-annot');
    if(note)this.editReading(note);
  }
  onReadingKey(event){
    const textEl=this.readingTextOf(event.target);
    if(!textEl)return;
    if(event.key==='Enter'&&event.shiftKey){
      event.preventDefault();
      const note=textEl.closest?.('.aw-annot');
      if(note)this.editReading(note);
    }else if(event.key===' '||event.key==='Enter'){
      event.preventDefault();this.toggleMask(textEl);
    }
  }
  viewOf(node){
    if(node?.closest?.('.markdown-embed,.hover-popover'))return null;
    return this.app?.workspace?.getLeavesOfType?.('markdown')?.map(l=>l.view).find(v=>v?.containerEl?.contains?.(node))??null;
  }
  editReading(note){
    if(note?.closest?.('.markdown-embed,.hover-popover')){new Notice('嵌入笔记或悬浮预览中的标注请到原笔记中修改。');return;}
    const meta=this.noteMeta.get(note),view=this.viewOf(note);
    const info=meta?.ctx?.getSectionInfo?.(meta.el),file=view?.file;
    const isFile=TFile?file instanceof TFile:Boolean(file?.path);
    if(!meta||!info||!isFile){new Notice('无法定位这条标注的源码，请在编辑视图中修改。');return;}
    // Prefer the raw Markdown spec from info.text so inline code, math, emphasis and links survive editing.
    const shownLines=String(info.text??'').split(/\r?\n/);
    const sectionText=shownLines.slice(info.lineStart,info.lineEnd+1).join('\n');
    const sourceHit=findSectionAnnotation(sectionText,meta.target,meta.spec,meta.ordinal,meta);
    const initialSpec=sourceHit?{note:sourceHit.note,dir:sourceHit.dir,color:sourceHit.color,custom:sourceHit.custom,line:sourceHit.line,highlight:sourceHit.highlight}:meta.spec;
    this.openModal(initialSpec,{
      title:'编辑标注',action:'保存',
      onRemove:()=>void this.rewriteReading(file,info,meta,''),
    },spec=>{
      this.rememberStyle(spec);
      void this.rewriteReading(file,info,meta,formatAnnotation(spec));
    });
  }
  async rewriteReading(file,info,meta,replacement){
    try{
      const shownLines=String(info.text??'').split(/\r?\n/);
      const expected=shownLines.slice(info.lineStart,info.lineEnd+1).join('\n');
      await this.app.vault.process(file,data=>{
        const {lines}=splitLines(data);
        const actual=lines.slice(info.lineStart,info.lineEnd+1).join('\n');
        if(actual!==expected)throw Error('笔记内容已变化，请稍后重试。');
        const updated=replaceSectionAnnotation(actual,meta.target,meta.spec,meta.ordinal,replacement,meta).split('\n');
        return spliceLines(data,info.lineStart,info.lineEnd,updated);
      });
      return true;
    }catch(error){new Notice(error?.message||'修改标注失败。');return false;}
  }
  activeMarkdownLeaf(){
    const leaves=this.app?.workspace?.getLeavesOfType?.('markdown')||[];
    if(MarkdownView&&typeof this.app?.workspace?.getActiveViewOfType==='function'){
      const active=this.app.workspace.getActiveViewOfType(MarkdownView);
      if(active)return leaves.find(l=>l.view===active)||{view:active};
    }
    if(this.lastMarkdownLeaf&&leaves.includes(this.lastMarkdownLeaf))return this.lastMarkdownLeaf;
    return leaves[0]??null;
  }
  activeMarkdownView(){return this.activeMarkdownLeaf()?.view??null;}
  async openSummary(){
    const view=this.activeMarkdownView(),file=view?.file;
    if(!view||!file){new Notice('请先打开一篇 Markdown 笔记。');return;}
    const raw=view.getMode?.()==='source'&&view.editor?view.editor.getValue():await this.app.vault.cachedRead(file);
    const title=file.basename||file.name?.replace(/\.md$/i,'')||'当前笔记';
    const items=collectNoteAnnotations(raw);
    const jump=item=>void this.jumpToAnnotation(file.path,item);
    const copy=async doc=>{
      const md=formatAnnotationSummary(title,items);
      await this.copyText(md,`已复制 ${items.length} 条标注汇总。`,doc||view.contentEl?.ownerDocument);
    };
    this.openSummaryModal({title,items,onJump:jump,onCopy:doc=>void copy(doc)});
  }
  openSummaryModal(props){new AnnotationSummaryModal(this.app,props).open();}
  // The annotation under the cursor, or overlapping the selection, with its row; or null.
  annotationAt(editor){
    const from=editor.getCursor('from'),to=editor.getCursor('to');
    if(from.line!==to.line)return null;
    const empty=from.ch===to.ch;
    const items=typeof editor.getValue==='function'
      ?collectNoteAnnotations(editor.getValue()).filter(a=>a.lineIndex===from.line)
      :(()=>{const line=editor.getLine(from.line);return findAnnotations(Format.maskVerbatimInLine(line),0,line);})();
    const found=items.find(a=>empty?a.markFrom<=from.ch&&from.ch<=a.to:a.markFrom<to.ch&&from.ch<a.to);
    return found?{...found,row:from.line}:null;
  }
  // Right-click: edit / remove the annotation under the cursor or selection (a selection inside
  // one would otherwise nest a second annotation in it), or add one to selected text.
  menu(menu,editor){
    if(!this.plugin.data?.settings)return;
    const selected=editor.getSelection(),at=this.annotationAt(editor);
    if(!at){
      if(selected.trim()&&!/[\r\n]/.test(selected))menu.addItem(item=>item.setTitle('添加标注').setIcon('message-square-plus').onClick(()=>this.add(editor)));
      return;
    }
    menu.addItem(item=>item.setTitle('编辑标注').setIcon('message-square-text').onClick(()=>this.edit(editor,at)));
    menu.addItem(item=>item.setTitle('删除标注').setIcon('message-square-x').onClick(()=>
      editor.replaceRange('',{line:at.row,ch:at.from},{line:at.row,ch:at.to})));
  }
  add(editor){
    const selected=editor.getSelection(),lead=selected.match(/^\s*/)[0],trail=selected.match(/\s*$/)[0];
    const from=editor.getCursor?.('from'),to=editor.getCursor?.('to');
    if(/[\r\n]/.test(selected)||(from&&to&&from.line!==to.line)){new Notice('手写标注仅支持单行选中文字。');return;}
    // Already highlighted text keeps one pair of ==.
    const target=selected.trim().replace(/^==([\s\S]*)==$/,'$1');
    if(!target||target.includes('==')||/^=|=$/.test(target)){new Notice('请选择一段不含 == 且首尾不为 = 的文字。');return;}
    const snap=typeof editor.getValue==='function'?editor.getValue():null;
    this.openModal({...Format.DEFAULTS,...this.lastStyle,note:''},{title:'添加标注',action:'添加标注'},spec=>{
      if(snap!==null&&editor.getValue()!==snap)throw Error('笔记内容已变化，请重新选中文字后再试。');
      this.rememberStyle(spec);
      const lineText=from&&typeof editor.getLine==='function'?editor.getLine(from.line):'';
      const out=`${lead}==${target}==${adaptReplacementForLine(lineText,formatAnnotation(spec))}${trail}`;
      if(from&&to&&typeof editor.replaceRange==='function')editor.replaceRange(out,from,to);
      else editor.replaceSelection(out);
    });
  }
  edit(editor,at){
    const snap=typeof editor.getValue==='function'?editor.getValue():null;
    const check=()=>{if(snap!==null&&editor.getValue()!==snap)throw Error('笔记内容已变化，请重新操作。');};
    this.openModal(at,{
      title:'编辑标注',action:'保存',
      onRemove:()=>{check();editor.replaceRange('',{line:at.row,ch:at.from},{line:at.row,ch:at.to});},
    },spec=>{
      check();
      this.rememberStyle(spec);
      const lineText=typeof editor.getLine==='function'?editor.getLine(at.row):'';
      editor.replaceRange(adaptReplacementForLine(lineText,formatAnnotation(spec)),{line:at.row,ch:at.from},{line:at.row,ch:at.to});
    });
  }
  quickAdd(editor){
    const at=this.annotationAt(editor);
    const snap=typeof editor.getValue==='function'?editor.getValue():null;
    const intact=()=>snap===null||editor.getValue()===snap;
    if(at){
      const target=editor.getLine(at.row).slice(at.targetFrom,at.targetTo);
      this.openQuickModal(target,at,spec=>{
        if(!intact())return false;
        this.rememberStyle(spec);
        editor.replaceRange(adaptReplacementForLine(editor.getLine(at.row),formatAnnotation(spec)),{line:at.row,ch:at.from},{line:at.row,ch:at.to});
      });
      return;
    }
    const selected=editor.getSelection(),lead=selected.match(/^\s*/)[0],trail=selected.match(/\s*$/)[0];
    const from=editor.getCursor('from'),to=editor.getCursor('to');
    if(!selected.trim()){new Notice('请先选中一段文字，或把光标放在已有标注上。');return;}
    if(/[\r\n]/.test(selected)||(from&&to&&from.line!==to.line)){new Notice('快速标注仅支持单行选中文字。');return;}
    const target=selected.trim().replace(/^==([\s\S]*)==$/,'$1');
    if(!target||target.includes('==')||/^=|=$/.test(target)){new Notice('请选择一段不含 == 且首尾不为 = 的文字。');return;}
    this.openQuickModal(target,{...Format.DEFAULTS,...this.lastStyle,note:''},spec=>{
      if(!intact())return false;
      this.rememberStyle(spec);
      editor.replaceRange(`${lead}==${target}==${adaptReplacementForLine(editor.getLine(from.line),formatAnnotation(spec))}${trail}`,from,to);
    });
  }
  openQuickModal(target,spec,submit){new QuickAnnotationModal(this.app,target,spec,submit).open();}
  openModal(spec,labels,submit){new AnnotationModal(this.app,spec,labels,submit).open();}
  displaySettings(container){
    const s=this.plugin.data.settings;
    new Setting(container).setName('标注布局')
      .addDropdown(d=>{
        for(const opt of Core.ANNOT_LAYOUTS)d.addOption(opt.id,opt.label);
        d.setValue(this.layoutMode()).onChange(v=>{s.annotLayout=v;this.refreshAllMargins();this.plugin.changed();});
      });
    new Setting(container).setName('页边标注宽度')
      .addSlider(sl=>sl.setLimits(Core.ANNOT_MARGIN_MIN,Core.ANNOT_MARGIN_MAX,10).setValue(this.marginWidth()).setDynamicTooltip().onChange(v=>{
        s.annotMarginWidth=v;this.refreshAllMargins();this.plugin.changed();
      }));
    new Setting(container).setName('标注字体').setDesc('手写标注使用的字体，填写本机已安装的字体名，多个用逗号分隔；留空依次使用手札体、翩翩体、行楷、霞鹜文楷和楷体。')
      .addText(t=>t.setPlaceholder('"LXGW WenKai", KaiTi').setValue(s.annotFont||'').onChange(v=>{
        s.annotFont=v.replace(/[;{}<>\\]/g,'').trim().slice(0,200);this.plugin.applyAppearanceEverywhere();this.plugin.changed();
      }));
  }
}
module.exports={Annotations,AnnotationModal,QuickAnnotationModal,AnnotationSummaryModal,noteNode,clampNotes,targetClasses,restoreMarginSizer};
