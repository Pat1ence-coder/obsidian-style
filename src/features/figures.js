'use strict';
const {Component,Modal,FuzzySuggestModal,Setting,Notice,TFile}=require('obsidian');
const {imagesIn,onlyImages,figureMarkdown,spacedFigure}=require('./figure-format');
const {findBlock}=require('./figure-edit');
const IMAGE=/\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i;
function validFigureWidth(item,fallback=''){
  const raw=item&&(item.size||item.width)?String(item.size||item.width):'';
  if(!raw)return fallback;
  const parts=raw.split('x').map(Number);
  return parts.length&&parts.every(n=>Number.isInteger(n)&&n>=1&&n<=4096)?raw:fallback;
}
class ImagePicker extends FuzzySuggestModal {
  constructor(feature,choose){
    super(feature.app);this.feature=feature;this.choose=choose;
    this.files=this.app.vault.getFiles().filter(f=>IMAGE.test(f.path));
    this.setPlaceholder('搜索笔记库中的图片');feature.modals.add(this);
  }
  getItems(){return this.files;}
  getItemText(file){return file.path;}
  onChooseItem(file){this.choose(file);}
  onClose(){super.onClose();this.feature.modals.delete(this);this.files=[];}
}
class FigureModal extends Modal {
  constructor(feature,editor,ctx){
    super(feature.app);this.feature=feature;this.editor=editor;this.ctx=ctx;this.source=ctx.file;
    this.snapshot=editor.getValue();
    const curFrom=editor.getCursor('from'),curTo=editor.getCursor('to'),rawSel=editor.getSelection();
    const selected=onlyImages(rawSel);
    if(selected){
      this.from=curFrom;this.to=curTo;
      this.sources=selected.map(item=>({reference:item.text}));
      this.layout=selected.length>1?'grid-2':'single';
      this.width=selected.length===1?validFigureWidth(selected[0],'640'):'640';
    }else{
      // Mixed prose or non-image selection: insert after the selection line instead of deleting user prose.
      const insertPos=rawSel?{line:curTo.line,ch:editor.getLine(curTo.line).length}:curTo;
      this.from=insertPos;this.to=insertPos;
      this.sources=[];this.layout='single';this.width='640';
    }
    this.align='center';this.caption='';
    this.closed=false;this.busy=false;feature.modals.add(this);
  }
  onOpen(){
    this.setTitle('插入排版图片');this.contentEl.addClass('aw-figure-modal');
    new Setting(this.contentEl).setName('布局').addDropdown(d=>{
      this.layoutDropdown=d;
      d.addOptions({single:'单张图片','grid-1':'多图 · 1 列','grid-2':'多图 · 2 列','grid-3':'多图 · 3 列','grid-4':'多图 · 4 列','mosaic-left':'多图 · 大图在左（一大多小）','mosaic-right':'多图 · 大图在右（一大多小）'}).setValue(this.layout).onChange(value=>{
        if(this.busy){d.setValue(this.layout);return;}
        if(value==='single'&&this.sources.length>1){new Notice('请先移除多余图片，或选择多图布局。');d.setValue(this.layout);return;}
        this.layout=value;this.updateLayout();
      });
    });
    const upload=this.contentEl.createEl('input',{type:'file'});
    upload.multiple=true;upload.accept='.png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,.avif';upload.hidden=true;
    upload.addEventListener('change',()=>{
      if(this.busy)return;
      const files=Array.from(upload.files||[]);
      if(files.some(file=>!IMAGE.test(file.name))){new Notice('请选择支持的图片文件。');return;}
      this.addSources(files.map(local=>({local})));upload.value='';
    });
    new Setting(this.contentEl).setName('添加图片')
      .addButton(b=>b.setButtonText('从笔记库添加').onClick(()=>{
        if(this.busy)return;
        new ImagePicker(this.feature,file=>{if(!this.closed&&!this.busy)this.addSources([{existing:file}]);}).open();
      }))
      .addButton(b=>b.setButtonText('从电脑选择').onClick(()=>{if(!this.busy)upload.click();}));
    this.sourceList=this.contentEl.createDiv({cls:'aw-figure-list'});this.renderSources();
    new Setting(this.contentEl).setName('图注（可选）').addText(t=>t.setPlaceholder('图 1 · 训练损失曲线').onChange(v=>this.caption=v));
    this.widthSetting=new Setting(this.contentEl).setName('宽度（px）').addText(t=>t.setPlaceholder('原图').setValue(this.width).onChange(v=>this.width=v));
    this.alignSetting=new Setting(this.contentEl).setName('对齐').addDropdown(d=>d.addOptions({left:'左对齐',center:'居中',right:'右对齐'}).setValue(this.align).onChange(v=>this.align=v));
    this.updateLayout();
    new Setting(this.contentEl).addButton(b=>b.setButtonText('取消').onClick(()=>this.close())).addButton(b=>{
      this.insertButton=b;b.setButtonText('插入').setCta().onClick(()=>this.insert());
    });
  }
  addSources(sources){
    if(this.closed||this.busy||!sources.length)return;
    this.sources=this.sources.filter(s=>s.reference||s.existing||s.local).concat(sources);
    if(this.sources.length>1&&this.layout==='single')this.layout='grid-2';
    this.layoutDropdown?.setValue(this.layout);this.renderSources();this.updateLayout();
  }
  moveSource(index,offset){
    const target=index+offset;
    if(this.closed||this.busy||index<0||target<0||index>=this.sources.length||target>=this.sources.length)return;
    [this.sources[index],this.sources[target]]=[this.sources[target],this.sources[index]];
    this.renderSources();
  }
  removeSource(index){
    if(this.closed||this.busy||index<0||index>=this.sources.length)return;
    this.sources.splice(index,1);
    if(this.sources.length<=1)this.layout='single';
    this.layoutDropdown?.setValue(this.layout);this.renderSources();this.updateLayout();
  }
  renderSources(){
    if(!this.sourceList)return;
    this.sourceList.empty();
    this.sources.forEach((source,index)=>{
      const label=source.existing?.path||source.local?.name||source.reference||'尚未选择图片';
      new Setting(this.sourceList).setName(`图片 ${index+1}`).setDesc(label)
        .addButton(b=>b.setButtonText('上移').setDisabled(index===0).onClick(()=>this.moveSource(index,-1)))
        .addButton(b=>b.setButtonText('下移').setDisabled(index===this.sources.length-1).onClick(()=>this.moveSource(index,1)))
        .addButton(b=>b.setButtonText('移除').onClick(()=>this.removeSource(index)));
    });
  }
  updateLayout(){
    const grid=this.layout!=='single';
    if(this.widthSetting)this.widthSetting.settingEl.hidden=grid;
    if(this.alignSetting)this.alignSetting.settingEl.hidden=grid;
  }
  unchanged(){return !this.closed && !this.feature.stopped && this.ctx.file===this.source && this.editor.getValue()===this.snapshot;}
  async insert(){
    if(this.busy || this.closed)return;
    let imported=0;
    try {
      const mode=this.layout==='single'?this.align:this.layout;
      const sources=this.sources.slice();
      // Validate all slots before importing; insert the complete group atomically.
      if(!sources.length)throw Error('请至少添加一张图片。');
      if(sources.some(source=>!source.reference&&!source.existing&&!source.local))throw Error('请为每个位置选择图片，或移除空位置。');
      figureMarkdown(sources.map(()=> '![[validation.png]]'),this.caption,this.width,mode);
      if(!this.unchanged())throw Error('原笔记已变化，请关闭窗口并重新插入，避免覆盖内容。');
      const lines=this.snapshot.split(/\r?\n/);
      if(findBlock(lines,this.from.line)||findBlock(lines,this.to.line))throw Error('光标位于已有插图块内，请移出插图块后再插入。');
      this.busy=true;this.insertButton.setDisabled(true);
      const references=[];
      for(const source of sources){
        if(source.local){
          const bytes=await source.local.arrayBuffer();
          if(!this.unchanged())throw Error('原笔记已变化或插入已取消。');
          const path=await this.app.fileManager.getAvailablePathForAttachment(source.local.name,this.source.path);
          if(!this.unchanged())throw Error('原笔记已变化或插入已取消。');
          source.existing=await this.app.vault.createBinary(path,bytes);
          source.local=null;imported++;
        }
        if(!this.unchanged())throw Error('原笔记已变化或插入已取消。');
        let reference=source.reference;
        if(source.existing){
          if(this.app.vault.getAbstractFileByPath(source.existing.path)!==source.existing)throw Error('图片已被移除，请重新选择。');
          const link=this.app.fileManager.generateMarkdownLink(source.existing,this.source.path);
          reference=link.startsWith('!')?link:'!'+link;
        }
        references.push(reference);
      }
      const markdown=figureMarkdown(references,this.caption,this.width,mode);
      const before=this.editor.getRange({line:0,ch:0},this.from);
      const end={line:this.editor.lastLine(),ch:this.editor.getLine(this.editor.lastLine()).length};
      const after=this.editor.getRange(this.to,end);
      this.editor.replaceRange(spacedFigure(before,after,markdown),this.from,this.to);
      this.close();this.editor.focus();
    }catch(error){new Notice((error.message||'插图失败，请重试。')+(imported?' 已导入的图片保留在附件目录，可继续使用。':''));}
    finally{this.busy=false;if(!this.closed)this.insertButton.setDisabled(false);}
  }
  onClose(){
    this.closed=true;this.feature.modals.delete(this);this.contentEl.empty();
    this.snapshot='';this.sources=[];this.sourceList=null;this.layoutDropdown=null;this.widthSetting=null;this.alignSetting=null;
  }
}
function convertSelection(editor) {
  const found=onlyImages(editor.getSelection());
  if(!found)return false;
  const from=editor.getCursor('from'),to=editor.getCursor('to');
  const lines=editor.getValue().split(/\r?\n/);
  if(findBlock(lines,from.line)||findBlock(lines,to.line))return false;
  const mode=found.length>1?'grid-2':'center';
  const width=found.length===1?validFigureWidth(found[0],''):'';
  const markdown=figureMarkdown(found.map(x=>x.text),'',width,mode);
  const before=editor.getRange({line:0,ch:0},from);
  const end={line:editor.lastLine(),ch:editor.getLine(editor.lastLine()).length};
  const after=editor.getRange(to,end);
  editor.replaceRange(spacedFigure(before,after,markdown),from,to);
  return true;
}
class Figures extends Component {
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;this.modals=new Set();this.stopped=false;}
  onload(){
    this.plugin.addCommand({id:'insert-figure',name:'插入排版图片',editorCheckCallback:(checking,editor,ctx)=>{
      if(!(ctx.file instanceof TFile)||ctx.file.extension!=='md')return false;
      if(!checking){
        const lines=editor.getValue().split(/\r?\n/),from=editor.getCursor('from'),to=editor.getCursor('to');
        if(findBlock(lines,from.line)||findBlock(lines,to.line)){new Notice('光标位于已有插图块内，请移出插图块后再插入。');return true;}
        new FigureModal(this,editor,ctx).open();
      }
      return true;
    }});
    this.registerEvent(this.app.workspace.on('editor-menu',(menu,editor)=>this.menu(menu,editor)));
  }
  menu(menu,editor){
    if(!editor)return;
    const found=onlyImages(editor.getSelection());
    if(!found)return;
    const from=editor.getCursor('from'),to=editor.getCursor('to');
    const lines=editor.getValue().split(/\r?\n/);
    if(findBlock(lines,from.line)||findBlock(lines,to.line))return;
    const label=found.length>1?`转为排版插图（${found.length} 张 · 2 列）`:'转为排版插图（居中）';
    menu.addItem(item=>item.setTitle(label).setIcon('layout-grid').onClick(()=>convertSelection(editor)));
  }
  onunload(){this.stopped=true;for(const modal of [...this.modals])modal.close();this.modals.clear();}
}
module.exports={Figures,FigureModal,convertSelection};
