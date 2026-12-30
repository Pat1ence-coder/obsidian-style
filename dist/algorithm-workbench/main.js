'use strict';
const __awModules={"main.js":(module,exports,__awRequire)=>{
'use strict';
const {Plugin, PluginSettingTab, Setting, Notice, TFile, editorInfoField} = require('obsidian');
const {EditorView} = require('@codemirror/view');
const Core = __awRequire("core.js");
const Dash = __awRequire("features/dashboard-data.js");
const {WorkbenchView,VIEW,NAME,viewIcon}=__awRequire("features/workbench.js");
const {FolderNotes}=__awRequire("features/folder-notes.js");
const {Figures}=__awRequire("features/figures.js");
const {ScreenshotNames}=__awRequire("features/screenshot-names.js");
const {FigureTools}=__awRequire("features/figure-tools.js");
const {Annotations}=__awRequire("features/annotations.js");
const {ScrollRuler}=__awRequire("features/scroll-ruler.js");
const {Decor}=__awRequire("features/decor.js");
const {WindowGlass}=__awRequire("features/window-glass.js");
const {Library}=__awRequire("features/library.js");
const {MarkdownPaste}=__awRequire("features/markdown-paste.js");
const {TypingMotion}=__awRequire("features/typing-motion.js");
// Stale classes (aw-palette-*, aw-style-*, aw-sidebar-hover-off, aw-ribbon-hide-off) stay here so older versions are cleaned up on reload.
const APPEARANCE=/^aw-(?:palette|style|caption|glass-fog)-|^aw-(?:figure-tools-off|glass|annot-recall|smooth-caret|sidebar-hover-off|ribbon-hide-off)$/;
// A created note counts as new when it is opened within this time.
const NEW_NOTE_OPEN_MS=10000;
// Settings are saved soon after a change; statistics gathered while typing wait longer, so
// data.json (and any sync of it) is not rewritten several times a second.
const SAVE_MS=750,TYPING_SAVE_MS=10000;
function backupStamp(d){
  const p=n=>String(n).padStart(2,'0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
// Copies an unreadable or invalid data.json aside before aborting, so user history is never lost.
async function preserveUnreadableData(adapter,dataPath,now=new Date()){
  if(!adapter||typeof adapter.exists!=='function'||typeof adapter.read!=='function'||typeof adapter.write!=='function')
    return {state:'unavailable'};
  try{
    if(!(await adapter.exists(dataPath)))return {state:'missing'};
    const backupPath=`${dataPath}.unreadable-${backupStamp(now)}`;
    await adapter.write(backupPath,await adapter.read(dataPath));
    return {state:'preserved',backupPath};
  }catch(error){return {state:'failed',error};}
}

class WorkbenchSettings extends PluginSettingTab {
  constructor(app,plugin){super(app,plugin);this.plugin=plugin;}
  display() {
    this.containerEl.replaceChildren(); const s=this.plugin.data.settings;
    this.containerEl.createEl('h3',{text:'文件与新建'});
    this.plugin.folderNotes.displaySettings(this.containerEl);
    this.plugin.markdownPaste.displaySettings(this.containerEl,Setting);
    this.containerEl.createEl('h3',{text:'图片与附件'});
    this.plugin.screenshotNames.displaySettings(this.containerEl);
    this.plugin.figureTools.displaySettings(this.containerEl);
    this.containerEl.createEl('h3',{text:'外观'});
    new Setting(this.containerEl).setName('图注与表注字号').setDesc('标准为比正文小一号（打印 9pt，对应小五号）；小为 8pt，大为 10pt。编号「图 1」「表 1」自动加粗。').addDropdown(d=>{
      for(const c of Core.CAPTION_SIZES)d.addOption(c.id,c.label);
      d.setValue(s.captionSize).onChange(v=>this.plugin.setCaptionSize(v));
    });
    this.plugin.windowGlass.displaySettings(this.containerEl,Setting);
    this.plugin.typingMotion.displaySettings(this.containerEl,Setting);
    this.plugin.annotations.displaySettings(this.containerEl);
    this.plugin.scrollRuler.displaySettings(this.containerEl,Setting);
    this.plugin.decor.displaySettings(this.containerEl,Setting);
    this.containerEl.createEl('h3',{text:'工作台与写作统计'});
    new Setting(this.containerEl).setName('启动时打开工作台').setDesc('在新标签页打开，保留原有笔记标签页。').addToggle(t=>t.setValue(s.openOnStartup).onChange(v=>{s.openOnStartup=v;this.plugin.changed();}));
    new Setting(this.containerEl).setName('记录写作量').setDesc('从启用后开始，仅统计本机编辑；关闭时不补记。').addToggle(t=>t.setValue(s.tracking).onChange(v=>{s.tracking=v;this.plugin.data.records={};this.plugin.changed();}));
    new Setting(this.containerEl).setName('状态栏显示今日进度').setDesc('在底部状态栏实时显示今日新增字数与目标进度，点击直接打开写作工作台。').addToggle(t=>t.setValue(s.statusBar!==false).onChange(v=>{s.statusBar=v;this.plugin.updateStatusBar();this.plugin.changed();}));
    new Setting(this.containerEl).setName('每日目标字数').setDesc('填写每日目标新增字数（如 1000）；填 0 或留空则按近期活跃日的日均值对比。').addText(t=>t.setPlaceholder('0（按日均对比）').setValue(s.dailyGoal?String(s.dailyGoal):'').onChange(v=>{
      const n=Math.trunc(Number(v.trim())||0);
      s.dailyGoal=n>0?Math.min(Core.MAX_DAILY_GOAL,n):0;
      this.plugin.updateStatusBar();this.plugin.changed();
    }));
    new Setting(this.containerEl).setName('最近编辑篇数').addSlider(t=>t.setLimits(3,30,1).setValue(s.recentLimit).setDynamicTooltip().onChange(v=>{s.recentLimit=v;this.plugin.changed();}));
    new Setting(this.containerEl).setName('排除文件夹').setDesc('每行一个相对笔记库的路径；同时影响新统计和最近编辑列表，保留历史记录。').addTextArea(t=>t.setValue(s.excludedFolders.join('\n')).onChange(v=>{
      s.excludedFolders=v.split('\n').map(x=>x.trim().replace(/^\/+|\/+$/g,'')).filter(Boolean);this.plugin.data.records={};this.plugin.changed();
    }));
    new Setting(this.containerEl).setName('立即打开工作台').addButton(b=>b.setButtonText('打开').onClick(()=>this.plugin.openWorkbench()));
  }
}

class WorkbenchPlugin extends Plugin {
  async onload() {
    this.saveQueue=Promise.resolve(); this.saving=false; this.saveRequested=false;
    this.documentCounts=new WeakMap(); this.recordDay=Core.dayKey(); this.session={last:null,span:0};
    // Created first: features added below may already ask for the appearance to be applied.
    this.stopped=false; this.readOnly=false; this.saveError=false; this.appearanceDocs=new Set();
    const adapter=this.app?.vault?.adapter;
    const dataPath=`${this.app?.vault?.configDir||'.obsidian'}/plugins/${this.manifest?.id||'algorithm-workbench'}/data.json`;
    let raw=await this.loadData();
    // An empty or literal-"null" file on disk is a truncated data.json, not a fresh install.
    if(raw===null&&typeof adapter?.exists==='function'){
      try{if(await adapter.exists(dataPath))raw=undefined;}catch{raw=undefined;}
    }
    try {this.data=Core.loadState(raw);}
    catch(error){
      this.stopped=true;this.readOnly=true;
      const backup=await preserveUnreadableData(adapter,dataPath);
      const detail=backup.state==='preserved'?`已自动备份为 ${backup.backupPath.split('/').pop()}，原文件未改动。`:'原文件未改动，请先备份 data.json。';
      new Notice(`工作台统计数据无法读取，已停止加载；${detail}`,10000);
      throw error;
    }
    this.folderNotes=this.addChild(new FolderNotes(this));
    this.markdownPaste=this.addChild(new MarkdownPaste(this));
    this.figures=this.addChild(new Figures(this));
    this.figureTools=this.addChild(new FigureTools(this));
    this.screenshotNames=this.addChild(new ScreenshotNames(this));
    this.scrollRuler=this.addChild(new ScrollRuler(this));
    this.decor=this.addChild(new Decor(this));
    this.windowGlass=this.addChild(new WindowGlass(this));
    this.typingMotion=this.addChild(new TypingMotion(this));
    this.registerView(VIEW,leaf=>new WorkbenchView(leaf,this));
    this.addRibbonIcon(viewIcon(),`打开${NAME}`,()=>this.openWorkbench());
    this.addCommand({id:'open-workbench',name:`打开${NAME}`,callback:()=>this.openWorkbench()});
    this.addCommand({id:'copy-weekly-summary',name:'复制本周写作周报',callback:()=>void this.copyWeeklySummary(0)});
    this.statusBarEl=typeof this.addStatusBarItem==='function'?this.addStatusBarItem():null;
    if(this.statusBarEl){
      this.statusBarEl.classList?.add?.('aw-status-badge','mod-clickable');
      this.statusBarEl.setAttribute?.('aria-label',`打开${NAME}`);
      this.statusBarEl.addEventListener?.('click',()=>void this.openWorkbench());
    }
    this.updateStatusBar();
    // The image library and annotation center: right-sidebar panes.
    this.library=this.addChild(new Library(this));
    this.annotations=this.addChild(new Annotations(this));
    // Palette and caption size are body classes read by both stylesheets; popout windows get
    // them too. Windows already open (plugin re-enabled, restored layout) are found via leaves.
    this.applyAppearanceEverywhere();
    this.app.workspace.onLayoutReady(()=>{if(!this.stopped)this.applyAppearanceEverywhere();});
    this.registerEvent(this.app.workspace.on('window-open',(_leaf,win)=>this.applyAppearance(win.document)));
    this.registerEvent(this.app.workspace.on('window-close',(_leaf,win)=>this.appearanceDocs.delete(win.document)));
    this.addSettingTab(new WorkbenchSettings(this.app,this));
    this.registerEditorExtension(EditorView.updateListener.of(update=>this.trackUpdate(update)));
    // Quitting closes the window without unloading plugins: flush pending reading memory and save.
    this.registerEvent(this.app.workspace.on('quit',tasks=>{
      this.scrollRuler?.flushAllMemory?.();
      if(this.saveTimer||this.saving||this.saveRequested||this.saveError)tasks.add(()=>this.flush());
    }));
    for(const event of ['create','modify','delete']) this.registerEvent(this.app.vault.on(event,file=>{
      if(event==='delete'&&file){
        const today=Core.dayKey();
        this.freshNotes?.delete(file.path);
        if(file instanceof TFile)Core.retractEmptyNewNote(this.data,file.path,today);
        else if(file.path){
          for(const p of Object.keys(this.data.records))if(p===file.path||p.startsWith(file.path+'/'))Core.retractEmptyNewNote(this.data,p,today);
        }
        this.scrollRuler?.forgetPath?.(file.path);
        if(this.data.reading){
          for(const p of Object.keys(this.data.reading))if(p===file.path||p.startsWith(file.path+'/'))delete this.data.reading[p];
        }
        this.updateStatusBar();
        this.scheduleSave();
      }
      this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{
      if(this.freshNotes?.has(oldPath)){
        const at=this.freshNotes.get(oldPath);
        this.freshNotes.delete(oldPath);
        if(file instanceof TFile&&file.extension==='md')this.freshNotes.set(file.path,at);
      }
      Core.renamePath(this.data,oldPath,file.path);
      this.scrollRuler?.renamePath?.(oldPath,file.path);
      if(file instanceof TFile&&Core.isExcluded(file.path,this.data.settings.excludedFolders)){
        Core.retractEmptyNewNote(this.data,file.path,Core.dayKey());
      }
      this.changed();
    }));
    this.registerInterval(window.setInterval(()=>{
      if(this.stopped)return;
      this.cleanRecords(); this.updateStatusBar(); this.scheduleRefresh(); if(this.saveError)this.scheduleSave();
    },60000));
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.scheduleRefresh()));
    this.app.workspace.onLayoutReady(()=>{
      if(this.stopped)return;
      // Vault emits create for every existing file while indexing; count only later ones. A new
      // note counts when this Obsidian opens it right after creating it (new note, a link to a
      // missing note, a daily note); files arriving by Sync, git or the file manager are not opened.
      this.registerEvent(this.app.vault.on('create',file=>this.noteCreated(file)));
      this.registerEvent(this.app.workspace.on('file-open',file=>this.trackCreate(file)));
      if(this.data.settings.openOnStartup)void this.openWorkbench();
    });
    this.scheduleSave();
  }
  trackUpdate(update) {
    if(!update.docChanged || !this.data.settings.tracking || this.stopped)return;
    const info=update.state.field(editorInfoField,false),file=info?.file;
    if(!(file instanceof TFile)||file.extension!=='md'||Core.isExcluded(file.path,this.data.settings.excludedFolders))return;
    // Ignore embedded CodeMirror sub-editors (such as Live Preview table cells) that share
    // editorInfoField with the parent note; Obsidian syncs their edits to info.editor.cm.
    if(info.editor?.cm&&update.view&&info.editor.cm!==update.view)return;
    if(update.view?.dom?.closest?.('.cm-table-widget'))return;
    const date=Core.dayKey(); this.cleanRecords(date);
    let active=false;
    for(const tr of update.transactions) {
      if(!tr.docChanged)continue;
      const user=['input','delete','undo','redo','move'].some(type=>tr.isUserEvent(type));
      const [before,after]=Core.transactionCounts(tr,this.documentCounts);
      Core.recordChange(this.data,file.path,before,after,date,user);
      if(this.countsTasks(tr,user))Core.recordTasks(this.data,file.path,Core.taskDelta(tr),date);
      active||=user;
    }
    if(active)Core.recordActivity(this.data,this.session);
    this.updateStatusBar();
    this.scheduleSave(TYPING_SAVE_MS);this.scheduleRefresh();
  }
  // Pasted or dragged lists are not newly completed work. A checkbox toggle may carry
  // no user-event annotation, so tiny unannotated replacements are accepted as well.
  countsTasks(tr,user){
    if(user)return !tr.isUserEvent('input.paste')&&!tr.isUserEvent('move');
    let size=0;tr.changes.iterChanges((fromA,toA,fromB,toB)=>{size+=(toA-fromA)+(toB-fromB);});
    return size<=2;
  }
  noteCreated(file){
    if(this.stopped||!(file instanceof TFile)||file.extension!=='md')return;
    const now=Date.now(),fresh=this.freshNotes??=new Map();
    // Oldest first: files that were never opened (a sync of many) are dropped as time passes.
    for(const [p,at] of fresh){if(now-at<=NEW_NOTE_OPEN_MS)break;fresh.delete(p);}
    fresh.delete(file.path);fresh.set(file.path,now);
  }
  trackCreate(file){
    const at=file?this.freshNotes?.get(file.path):undefined;
    if(at===undefined)return;
    this.freshNotes.delete(file.path);
    if(Date.now()-at>NEW_NOTE_OPEN_MS)return;
    if(this.stopped||!this.data.settings.tracking||!(file instanceof TFile)||file.extension!=='md'||Core.isExcluded(file.path,this.data.settings.excludedFolders))return;
    Core.recordNote(this.data,Core.dayKey(),file.path);this.changed();
  }
  cleanRecords(date=Core.dayKey()) {
    if(this.recordDay===date)return;
    this.recordDay=date;
    if(Core.pruneRecords(this.data,date))this.scheduleSave();
  }
  scheduleSave(delay=SAVE_MS){
    if(this.stopped||this.readOnly||!this.data)return;
    if(this.saving){this.saveRequested=true;return;}
    // A sooner save replaces a later one already waiting.
    const due=Date.now()+delay;
    if(this.saveTimer&&this.saveDue<=due)return;
    clearTimeout(this.saveTimer);this.saveDue=due;
    this.saveTimer=setTimeout(()=>{this.saveTimer=null;void this.flush();},delay);
  }
  flush(){
    if(this.readOnly||!this.data)return this.saveQueue;
    this.saveRequested=true;
    if(this.saving)return this.saveQueue;
    clearTimeout(this.saveTimer); this.saveTimer=null; this.saving=true;
    // Allocate one snapshot only when its write starts. Further updates coalesce.
    this.saveQueue=(async()=>{
      try {
      while(this.saveRequested){
        this.saveRequested=false;
        try {
          const snapshot=JSON.parse(JSON.stringify(this.data));
          await this.saveData(snapshot); this.saveError=false;
        } catch(error) {
          if(!this.saveError)new Notice('工作台统计保存失败，请检查磁盘空间或权限。');
          this.saveError=true; this.saveRequested=true;
          console.error('Algorithm Workbench: save failed',error);
          break; // Retry on the next timer, not an unbounded error loop.
        }
      }
      } finally { this.saving=false; }
    })();
    return this.saveQueue;
  }
  scheduleRefresh(){
    if(this.stopped || !this.app.workspace.getLeavesOfType(VIEW).length)return;
    if(!this.refreshTimer)this.refreshTimer=setTimeout(()=>{
      this.refreshTimer=null; if(this.stopped)return;
      for(const leaf of this.app.workspace.getLeavesOfType(VIEW))leaf.view?.refresh?.();
    },1500);
  }
  async openWorkbench(){
    try {
      let leaf=this.app.workspace.getLeavesOfType(VIEW)[0];
      if(!leaf){leaf=this.app.workspace.getLeaf('tab');await leaf.setViewState({type:VIEW,active:true});}
      else if(!(leaf.view instanceof WorkbenchView)){await leaf.setViewState({type:VIEW,active:true});}
      await this.app.workspace.revealLeaf(leaf);
    }catch(error){new Notice('工作台打开失败，请尝试重新启用插件。');console.error(error);}
  }
  // Appearance settings are body classes read by both stylesheets.
  appearanceClasses(){
    const s=this.data.settings;
    return ['aw-caption-'+s.captionSize].concat(s.figureTools?[]:['aw-figure-tools-off'],this.windowGlass?.classes()??[],this.typingMotion?.classes()??[],this.annotations?.recall?['aw-annot-recall']:[]);
  }
  applyAppearance(doc){
    if(!doc?.body)return;
    (this.appearanceDocs??=new Set()).add(doc);
    const body=doc.body,wanted=this.appearanceClasses();
    for(const name of [...body.classList])if(APPEARANCE.test(name)&&!wanted.includes(name))body.classList.remove(name);
    for(const name of wanted)body.classList.add(name);
    // The handwriting face for annotations, when the user names one.
    const font=this.data?.settings?.annotFont||'';
    if(font)body.style.setProperty('--aw-annot-font',font);else body.style.removeProperty('--aw-annot-font');
  }
  applyAppearanceEverywhere(){
    const docs=new Set(this.appearanceDocs);
    docs.add(this.app.workspace.containerEl?.ownerDocument);
    this.app.workspace.iterateAllLeaves?.(leaf=>docs.add(leaf.view?.containerEl?.ownerDocument));
    for(const doc of docs)this.applyAppearance(doc);
  }
  setCaptionSize(id){
    if(!Core.CAPTION_SIZES.some(c=>c.id===id)||this.data.settings.captionSize===id)return;
    this.data.settings.captionSize=id;
    this.applyAppearanceEverywhere();
    this.changed();
  }
  saveReading(path,item){
    if(this.stopped||this.readOnly||!this.data?.reading)return;
    if(Core.setReading(this.data.reading,path,item))this.scheduleSave(TYPING_SAVE_MS);
  }
  updateStatusBar(){
    const el=this.statusBarEl,s=this.data?.settings;
    if(!el)return;
    if(this.stopped||!s?.tracking||s.statusBar===false){el.hidden=true;return;}
    el.hidden=false;
    const fmt=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n);
    const today=this.data.days[Core.dayKey()],chars=today?.characters||0,score=Core.dayScore(today),goal=s.dailyGoal||0;
    const met=goal>0&&chars>=goal;
    const text=goal>0
      ?(met?`今日 ${fmt(chars)} / ${fmt(goal)} 字 ✓`:`今日 ${fmt(chars)} / ${fmt(goal)} 字 · ${Math.min(999,Math.round(chars/goal*100))}%`)
      :(score>0?`今日 ${fmt(chars)} 字 · ${fmt(score)} 分`:'今日 0 字');
    if(el.textContent!==text)el.textContent=text;
    el.classList?.toggle?.('is-goal-met',met);
    const tip=goal>0?`今日新增 ${fmt(chars)} 字，目标 ${fmt(goal)} 字（点击打开${NAME}）`:`今日新增 ${fmt(chars)} 字，贡献 ${fmt(score)} 分（点击打开${NAME}）`;
    if(el.title!==tip)el.title=tip;
  }
  async copyWeeklySummary(weekOffset=0,doc=null){
    const review=Dash.weeklyReview(this.data,new Date(),weekOffset);
    const md=Dash.formatWeeklyMarkdown(review);
    const clip=doc?.defaultView?.navigator?.clipboard
      ??globalThis.activeWindow?.navigator?.clipboard
      ??this.app?.workspace?.activeLeaf?.view?.containerEl?.ownerDocument?.defaultView?.navigator?.clipboard
      ??this.app?.workspace?.containerEl?.ownerDocument?.defaultView?.navigator?.clipboard
      ??globalThis.navigator?.clipboard;
    if(!clip?.writeText){new Notice('当前环境不支持剪贴板写入。');return false;}
    try{await clip.writeText(md);new Notice(`已复制写作周报（${review.startDate} 至 ${review.endDate}）。`);return true;}
    catch{new Notice('复制周报失败。');return false;}
  }
  changed(){this.updateStatusBar();this.scheduleSave();this.scheduleRefresh();}
  onunload(){
    this.scrollRuler?.flushAllMemory?.();
    this.windowGlass?.onunload();
    this.typingMotion?.onunload();
    for(const doc of this.appearanceDocs??[]){
      for(const name of [...doc.body.classList])if(APPEARANCE.test(name))doc.body.classList.remove(name);
      doc.body.style.removeProperty('--aw-annot-font');
    }
    this.stopped=true;clearTimeout(this.saveTimer);clearTimeout(this.refreshTimer);this.documentCounts=new WeakMap();if(this.data)void this.flush();
    // Workbench tabs stay where they are: after an update they come back in place (Obsidian's
    // plugin guidelines: do not detach leaves on unload).
  }
}
module.exports=WorkbenchPlugin;

},
"core.js":(module,exports,__awRequire)=>{
'use strict';
const Library = __awRequire("features/library-data.js");
const DEFAULT_SETTINGS = { nameScreenshots: true, folderNotes: true, openOnStartup: true, tracking: true, statusBar: true, dailyGoal: 0, recentLimit: 8, range: 90, metric: 'score', captionSize: 'normal', figureTools: true, scrollRuler: true, rulerHeadings: true, rulerHeadingLevels: 4, rulerMemory: true, pasteSource: true, smoothCaret: true, decorImage: '', glass: true, glassFog: 'normal', annotFont: '', annotLayout: 'smart', annotMarginWidth: 190, excludedFolders: ['Templates', 'templates'] };
const MAX_DAILY_GOAL = 100000;
const RANGES = [30, 90, 180, 365];
// Figure and table caption sizes; body class aw-caption-<id>, defined in figures.css.
const CAPTION_SIZES = [{id:'small', label:'小'}, {id:'normal', label:'标准'}, {id:'large', label:'大'}];
// How much fog lies over the paper behind the window glass.
const GLASS_FOGS = [{id:'light', label:'淡'}, {id:'normal', label:'标准'}, {id:'strong', label:'浓'}];
// Maximum heading depth indexed by the right-edge scroll ruler.
const RULER_HEADING_LEVELS = [{id:2, label:'H1–H2'}, {id:3, label:'H1–H3'}, {id:4, label:'H1–H4'}, {id:6, label:'全部（H1–H6）'}];
// Reading-view placement modes for handwritten annotations.
const ANNOT_LAYOUTS = [{id:'smart', label:'智能页边'}, {id:'inline', label:'仅行内'}, {id:'left', label:'统一左页边'}, {id:'right', label:'统一右页边'}];
const ANNOT_MARGIN_MIN = 140, ANNOT_MARGIN_MAX = 260;
// Score weights are documented in the dashboard; values are derived, never stored.
const METRICS = [
  {key:'score', label:'贡献分', unit:'分'},
  {key:'characters', label:'新增字数', unit:'字'},
  {key:'minutes', label:'编辑时长', unit:'分钟'},
  {key:'focus', label:'深度专注', unit:'分钟'},
  {key:'notes', label:'新建笔记', unit:'篇'},
  {key:'tasks', label:'完成任务', unit:'项'}
];
const COUNTERS = ['minutes', 'focus', 'notes', 'tasks'];
const IDLE_GAP = 5, FOCUS_SPAN = 25;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const dict = () => Object.create(null);
function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function shiftDay(date, n) {
  const d = new Date(date); d.setHours(12,0,0,0); d.setDate(d.getDate()+n); return d;
}
function countCharacters(text) {
  let count = 0;
  for (const ch of text) if (!/\s/u.test(ch)) count++;
  return count;
}
// Weak keys do not retain closed editors or obsolete immutable documents.
function transactionCounts(tr, cache) {
  const beforeDoc = tr.startState.doc, afterDoc = tr.newDoc;
  let before = cache.get(beforeDoc);
  if (before === undefined) { before = countCharacters(beforeDoc.toString()); cache.set(beforeDoc, before); }
  let delta = 0, splitSurrogate = false;
  const splitsPair = (doc, pos) => pos > 0 && pos < doc.length && /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(doc.sliceString(pos-1,pos+1));
  tr.changes.iterChanges((fromA,toA,fromB,toB,inserted) => {
    delta += countCharacters(inserted.toString()) - countCharacters(beforeDoc.sliceString(fromA,toA));
    if (splitsPair(beforeDoc,fromA) || splitsPair(beforeDoc,toA) || splitsPair(afterDoc,fromB) || splitsPair(afterDoc,toB)) splitSurrogate = true;
  });
  const after = splitSurrogate ? countCharacters(afterDoc.toString()) : before + delta;
  cache.set(afterDoc,after);
  return [before,after];
}
function pruneRecords(data, date) {
  let changed = false;
  for (const [path, record] of Object.entries(data.records)) {
    if (record.day !== date) { delete data.records[path]; changed = true; }
  }
  return changed;
}
const MAX_READING = 200;
function loadReading(raw) {
  const out = dict();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = [];
  for (const [path, item] of Object.entries(raw)) {
    if (!path || !item || typeof item !== 'object') continue;
    const p = Number(item.p), at = Number.isFinite(item.at) ? Math.trunc(item.at) : 0;
    if (!(p > 0 && p < 1)) continue;
    const rec = { p: Math.round(p * 10000) / 10000, at };
    if (Number.isInteger(item.line) && item.line >= 0) rec.line = item.line;
    if (typeof item.text === 'string' && item.text.trim()) rec.text = item.text.trim().slice(0, 120);
    if (Number.isFinite(item.hp) && item.hp >= 0 && item.hp <= 1) rec.hp = Math.round(item.hp * 10000) / 10000;
    entries.push([path, rec]);
  }
  entries.sort((a, b) => b[1].at - a[1].at);
  for (const [path, rec] of entries.slice(0, MAX_READING)) out[path] = rec;
  return out;
}
function setReading(reading, path, item) {
  if (!reading || !path) return false;
  if (!item || !(item.p > 0.03 && item.p < 0.98)) {
    if (!own(reading, path)) return false;
    delete reading[path]; return true;
  }
  const prev = own(reading, path) ? reading[path] : null;
  if (prev && Math.abs(prev.p - item.p) < 0.002 && prev.line === item.line && prev.text === item.text) return false;
  reading[path] = item;
  const keys = Object.keys(reading);
  if (keys.length > MAX_READING) {
    keys.sort((a, b) => (reading[a]?.at || 0) - (reading[b]?.at || 0));
    for (const k of keys.slice(0, keys.length - MAX_READING)) delete reading[k];
  }
  return true;
}
function emptyData(now = new Date()) {
  return { version: 2, started: dayKey(now), activityStarted: dayKey(now), settings: {...DEFAULT_SETTINGS}, days: dict(), records: dict(), library: Library.emptyLibrary(), reading: dict() };
}
function validCount(n) { return Number.isSafeInteger(n) && n >= 0; }
function loadState(raw, now = new Date()) {
  if (raw === null) return emptyData(now);
  // Obsidian returns null when data.json is absent, and undefined when an existing file fails JSON.parse.
  if (raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) throw Error('无法识别统计文件格式');
  if (![1,2].includes(raw.version) || !raw.days || !raw.records || !DATE.test(raw.started)) throw Error('无法识别统计文件格式');
  // Version 1 only tracked characters; the other activity counters start at migration.
  if (raw.version === 2 && !DATE.test(raw.activityStarted)) throw Error('无法识别统计文件格式');
  const d = emptyData(now); d.started = raw.started;
  if (raw.version === 2) d.activityStarted = raw.activityStarted;
  const s = raw.settings || {};
  for (const name of ['openOnStartup', 'tracking', 'statusBar', 'folderNotes', 'nameScreenshots', 'figureTools', 'scrollRuler', 'rulerHeadings', 'rulerMemory', 'glass', 'pasteSource', 'smoothCaret']) if (typeof s[name] === 'boolean') d.settings[name] = s[name];
  if (Number.isInteger(s.dailyGoal) && s.dailyGoal >= 0) d.settings.dailyGoal = Math.min(MAX_DAILY_GOAL, s.dailyGoal);
  if (RANGES.includes(s.range)) d.settings.range = s.range;
  if (METRICS.some(m => m.key === s.metric)) d.settings.metric = s.metric;
  if (CAPTION_SIZES.some(x => x.id === s.captionSize)) d.settings.captionSize = s.captionSize;
  if (RULER_HEADING_LEVELS.some(x => x.id === s.rulerHeadingLevels)) d.settings.rulerHeadingLevels = s.rulerHeadingLevels;
  if (typeof s.decorImage === 'string') d.settings.decorImage = s.decorImage.trim().replace(/^\/+/, '').slice(0, 500);
  if (GLASS_FOGS.some(x => x.id === s.glassFog)) d.settings.glassFog = s.glassFog;
  if (typeof s.annotFont === 'string') d.settings.annotFont = s.annotFont.replace(/[;{}<>\\]/g, '').trim().slice(0, 200);
  if (ANNOT_LAYOUTS.some(x => x.id === s.annotLayout)) d.settings.annotLayout = s.annotLayout;
  if (Number.isInteger(s.annotMarginWidth)) d.settings.annotMarginWidth = Math.min(ANNOT_MARGIN_MAX, Math.max(ANNOT_MARGIN_MIN, s.annotMarginWidth));
  if (Number.isInteger(s.recentLimit)) d.settings.recentLimit = Math.min(30, Math.max(3,s.recentLimit));
  if (Array.isArray(s.excludedFolders)) d.settings.excludedFolders = s.excludedFolders.filter(x=>typeof x==='string').map(x=>x.trim().replace(/^\/+|\/+$/g,'')).filter(Boolean);
  for (const [date, value] of Object.entries(raw.days)) {
    if (!DATE.test(date) || !value || !value.files || !validCount(value.characters)) throw Error('统计日期或数值损坏');
    const files = dict();
    for (const [path, count] of Object.entries(value.files)) {
      if (!validCount(count)) throw Error('文件统计损坏');
      files[path] = count;
    }
    if (Object.values(files).reduce((a,b)=>a+b,0) !== value.characters) throw Error('统计总数不一致');
    const day = { characters: value.characters, files };
    for (const key of COUNTERS) if (value[key] !== undefined) {
      if (!validCount(value[key])) throw Error('活动统计损坏');
      if (value[key]) day[key] = value[key];
    }
    d.days[date] = day;
  }
  for (const [path,r] of Object.entries(raw.records)) {
    if (!r || !DATE.test(r.day) || !validCount(r.peak) || !validCount(r.last) || r.peak < r.last) throw Error('计数基线损坏');
    if ((r.taskNet !== undefined && !Number.isSafeInteger(r.taskNet)) || (r.taskPeak !== undefined && !validCount(r.taskPeak))) throw Error('任务基线损坏');
    if (r.created !== undefined && typeof r.created !== 'boolean') throw Error('计数基线损坏');
    if (r.day === dayKey(now)) d.records[path] = {...r};
  }
  // Ratings and tags of the image library, plus per-note reading positions: optional, malformed dropped.
  d.library = Library.loadLibrary(raw.library);
  d.reading = loadReading(raw.reading);
  return d;
}
function isExcluded(path, folders) {
  return folders.some(folder => path === folder || path.startsWith(folder + '/'));
}
// Each day's high-water mark counts growth once. Non-user changes move the
// baseline without adding activity; no note contents are stored.
function recordChange(data, path, before, after, date, userEdit = true) {
  let r = own(data.records,path) ? data.records[path] : null;
  if (!r || r.day !== date) r = { day:date, peak:before, last:before };
  if (r.last !== before) r.peak = Math.max(before, r.peak + before-r.last);
  if (!userEdit) {
    r.peak = Math.max(after, r.peak + after-before);
    r.last = after; data.records[path] = r; return 0;
  }
  const added = Math.max(0, after-r.peak);
  r.peak = Math.max(r.peak, after); r.last = after; data.records[path] = r;
  if (added) {
    const day = ensureDay(data,date); day.characters += added;
    day.files[path] = (own(day.files,path) ? day.files[path] : 0) + added;
  }
  return added;
}
function ensureDay(data, date) {
  if (!own(data.days,date)) data.days[date] = {characters:0,files:dict()};
  return data.days[date];
}
// Editing time: minutes containing edits, plus pauses of at most IDLE_GAP minutes
// between them. Once a continuous session reaches FOCUS_SPAN it all counts as focus.
// Sessions split cleanly at local midnight so Day 1 focus/minutes never spill into Day 2.
function recordActivity(data, session, now = Date.now()) {
  const minute = Math.floor(now/60000), gap = session.last == null ? Infinity : minute-session.last;
  if (gap <= 0) { if (gap < 0) session.last = minute; return 0; }
  const date = dayKey(new Date(now));
  const prevDate = session.day || (session.last != null ? dayKey(new Date(session.last * 60000)) : null);
  const continuous = (!prevDate || prevDate === date) && gap <= IDLE_GAP;
  const added = continuous ? gap : 1;
  session.span = continuous ? (session.span||0)+gap : 1;
  session.last = minute;
  session.day = date;
  const day = ensureDay(data, date);
  day.minutes = (day.minutes||0)+added;
  const focus = session.span < FOCUS_SPAN ? 0 : session.span-added < FOCUS_SPAN ? session.span : added;
  if (focus) day.focus = (day.focus||0)+focus;
  return added;
}
const TASK_DONE_LINE = /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[[xX]\](?:[ \t]|$)/;
const TASK_DONE_TEST = /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[[xX]\](?:[ \t]|$)/m;
function doneTasks(doc, ranges) {
  const spans = [];
  let start = -1, end = -1;
  const push = () => { if (end >= 0) spans.push([start, end]); };
  for (const [from,to] of ranges) {
    const a = doc.lineAt(from).from, b = doc.lineAt(to).to;
    if (a <= end) { end = Math.max(end,b); continue; }
    push(); start = a; end = b;
  }
  push();
  if (!spans.length) return 0;
  // Fast path: skip prefix scan when no touched line looks like a completed task.
  let hasCandidate = false;
  for (const [a,b] of spans) {
    if (TASK_DONE_TEST.test(doc.sliceString(a,b))) { hasCandidate = true; break; }
  }
  if (!hasCandidate) return 0;
  // Scan from line 0 through the last touched line to exclude YAML front matter and fenced code.
  const maxEnd = spans[spans.length-1][1];
  const lines = doc.sliceString(0, maxEnd).split('\n');
  let i = 0, pos = 0, fence = null, total = 0;
  if (lines[0]?.replace(/\r$/,'').trim() === '---') {
    // Look ahead past maxEnd so incremental edits inside valid YAML frontmatter still see the closing "---".
    let fmEndPos = -1;
    if (typeof doc.line === 'function' && Number.isInteger(doc.lines)) {
      for (let n = 2; n <= doc.lines; n++) {
        if (/^(?:---|\.\.\.)\s*$/.test(doc.line(n).text.replace(/\r$/,''))) { fmEndPos = doc.line(n).to; break; }
      }
    } else {
      const restStart = lines[0].length + 1;
      const rest = doc.sliceString(restStart).split('\n');
      let p = restStart;
      for (const r of rest) {
        if (/^(?:---|\.\.\.)\s*$/.test(r.replace(/\r$/,''))) { fmEndPos = p + r.length; break; }
        p += r.length + 1;
      }
    }
    if (fmEndPos >= 0) {
      if (maxEnd <= fmEndPos) return 0;
      while (i < lines.length && pos <= fmEndPos) { pos += lines[i].length + 1; i++; }
    }
  }
  for (; i < lines.length; i++) {
    const raw = lines[i], lineFrom = pos, lineTo = pos + raw.length;
    pos = lineTo + 1;
    const clean = raw.replace(/\r$/,'');
    const quotePrefix = /^(?:\s*>)*/.exec(clean)[0], quoteDepth = (quotePrefix.match(/>/g)||[]).length;
    const body = clean.slice(quotePrefix.length);
    if (fence) {
      if (quoteDepth < fence.quotes) { fence = null; }
      else if (new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body)) { fence = null; continue; }
      else continue;
    }
    const open = /^\s*(`{3,}|~{3,})(.*)$/.exec(body);
    if (open && !(open[1][0]==='`' && open[2].includes('`'))) { fence = {char:open[1][0],len:open[1].length,quotes:quoteDepth}; continue; }
    if (!TASK_DONE_LINE.test(clean)) continue;
    if (spans.some(([a,b]) => lineFrom >= a && lineFrom <= b)) total++;
  }
  return total;
}
// Net change of checked task lines, reading only the lines a transaction touched.
function taskDelta(tr) {
  const before = [], after = [];
  tr.changes.iterChanges((fromA,toA,fromB,toB) => { before.push([fromA,toA]); after.push([fromB,toB]); });
  return doneTasks(tr.newDoc,after)-doneTasks(tr.startState.doc,before);
}
// Like characters, a per-file daily high-water mark: re-ticking the same task counts once.
function recordTasks(data, path, delta, date) {
  const r = own(data.records,path) ? data.records[path] : null;
  if (!delta || !r || r.day !== date) return 0;
  r.taskNet = (r.taskNet||0)+delta;
  const added = Math.max(0, r.taskNet-(r.taskPeak||0));
  r.taskPeak = Math.max(r.taskPeak||0, r.taskNet);
  if (added) { const day = ensureDay(data,date); day.tasks = (day.tasks||0)+added; }
  return added;
}
function recordNote(data, date, path) {
  const day = ensureDay(data,date);
  day.notes = (day.notes||0)+1;
  if (path) {
    const prev = own(data.records,path) && data.records[path].day === date ? data.records[path] : { day:date, peak:0, last:0 };
    prev.created = true;
    data.records[path] = prev;
  }
}
// Retracts a same-day newly created empty note when deleted (or moved into an excluded folder),
// while preserving historical character contributions of written notes.
function retractEmptyNewNote(data, path, date) {
  if (!path || !own(data.records,path)) return false;
  const r = data.records[path];
  delete data.records[path];
  if (!r || r.day !== date || !r.created) return false;
  const day = data.days[date];
  if (!day || (own(day.files,path) && day.files[path] > 0) || !(day.notes > 0)) return false;
  if (day.notes > 1) day.notes -= 1; else delete day.notes;
  return true;
}
const round1 = n => Math.round(n*10)/10;
function dayScore(day) {
  if (!day) return 0;
  return round1(day.characters/100 + (day.minutes||0)/10 + (day.focus||0)/10 + (day.notes||0)*2 + (day.tasks||0));
}
function metricValue(day, key) {
  if (key === 'score') return dayScore(day);
  return day ? (key === 'characters' ? day.characters : day[key]||0) : 0;
}
function lastDays(now, n) { return Array.from({length:n},(_,i)=>dayKey(shiftDay(now,i-n+1))); }
function summary(data, now, n) {
  const totals = {score:0,characters:0,minutes:0,focus:0,notes:0,tasks:0,active:0,longest:0};
  let run = 0;
  for (const date of lastDays(now,n)) {
    const day = data.days[date], score = dayScore(day);
    for (const {key} of METRICS) totals[key] += metricValue(day,key);
    if (score > 0) { totals.active++; run++; totals.longest = Math.max(totals.longest,run); } else run = 0;
  }
  totals.score = round1(totals.score);
  return totals;
}
// A streak survives until the end of today: an idle today still shows yesterday's run.
function currentStreak(data, now = new Date()) {
  let streak = 0, offset = dayScore(data.days[dayKey(now)]) > 0 ? 0 : -1;
  while (dayScore(data.days[dayKey(shiftDay(now,offset))]) > 0) { streak++; offset--; }
  return streak;
}
// Personal intensity: a value's rank among the user's own active days in the chosen
// range, split into quarters. Ranks stay meaningful with only a few active days.
function activeValues(values) { return values.filter(v=>v>0).sort((a,b)=>a-b); }
function rankOf(value, sorted) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo+hi) >> 1; if (sorted[mid] <= value) lo = mid+1; else hi = mid; }
  return lo/sorted.length;
}
function intensity(value, sorted) {
  if (value <= 0) return 0;
  if (!sorted.length) return 4;
  return Math.min(4, Math.max(1, Math.ceil(rankOf(value,sorted)*4)));
}
function percentile(value, sorted) {
  if (value <= 0 || !sorted.length) return null;
  return Math.round(rankOf(value,sorted)*100);
}
function renamePath(data, oldPath, newPath) {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const renamed = path => path === oldPath ? newPath : path.startsWith(oldPath+'/') ? newPath+path.slice(oldPath.length) : null;
  for (const [path,r] of Object.entries(data.records)) {
    const next = renamed(path); if (!next || next === path) continue;
    data.records[next] = r; delete data.records[path];
  }
  for (const day of Object.values(data.days)) for (const [path,n] of Object.entries(day.files)) {
    const next = renamed(path); if (!next || next === path) continue;
    day.files[next] = (own(day.files,next) ? day.files[next] : 0)+n; delete day.files[path];
  }
  if (data.library) Library.renameInLibrary(data.library, oldPath, newPath);
  if (data.reading) for (const [path, rec] of Object.entries(data.reading)) {
    const next = renamed(path); if (!next || next === path) continue;
    data.reading[next] = rec; delete data.reading[path];
  }
}
function recentFiles(files, settings) {
  return files.filter(f=>!isExcluded(f.path,settings.excludedFolders)).sort((a,b)=>b.stat.mtime-a.stat.mtime || a.path.localeCompare(b.path)).slice(0,settings.recentLimit);
}
function calendarDays(now, weeks) {
  const monday = shiftDay(now,-((now.getDay()+6)%7));
  const start = shiftDay(monday,-7*(weeks-1));
  return Array.from({length:weeks*7},(_,i)=>dayKey(shiftDay(start,i)));
}
module.exports = {transactionCounts,pruneRecords,DEFAULT_SETTINGS,MAX_DAILY_GOAL,RANGES,METRICS,CAPTION_SIZES,GLASS_FOGS,RULER_HEADING_LEVELS,ANNOT_LAYOUTS,ANNOT_MARGIN_MIN,ANNOT_MARGIN_MAX,dayKey,shiftDay,countCharacters,emptyData,loadState,loadReading,setReading,isExcluded,recordChange,
  recordActivity,taskDelta,recordTasks,recordNote,retractEmptyNewNote,dayScore,metricValue,lastDays,summary,currentStreak,activeValues,intensity,percentile,renamePath,recentFiles,calendarDays};

},
"features/library-data.js":(module,exports,__awRequire)=>{
'use strict';
// The image library (素材库), data side: which vault files are images, how they are filtered,
// sorted, shuffled, grouped by folder, analysed for dominant colours and laid out in columns,
// and the ratings and tags the plugin keeps for them. Nothing here touches Obsidian or the DOM.
const STILL=['png','jpg','jpeg','webp','avif','bmp'];
const IMAGE=new Set([...STILL,'gif','svg']);
const TYPES=[{id:'all',label:'全部类型'},{id:'still',label:'图片'},{id:'gif',label:'GIF'},{id:'svg',label:'SVG'}];
const SHAPES=[
  {id:'all',label:'全部比例'},
  {id:'landscape',label:'横图'},
  {id:'portrait',label:'竖图'},
  {id:'square',label:'方图'},
  {id:'wide',label:'宽幅 16:9+'},
  {id:'long',label:'长截图'},
];
const COLORS=[
  {id:'all',label:'全部颜色',hex:''},
  {id:'red',label:'红色系',hex:'#ef5350'},
  {id:'orange',label:'橙色系',hex:'#f59e0b'},
  {id:'yellow',label:'黄色系',hex:'#eab308'},
  {id:'green',label:'绿色系',hex:'#22c55e'},
  {id:'cyan',label:'青色系',hex:'#06b6d4'},
  {id:'blue',label:'蓝色系',hex:'#3b82f6'},
  {id:'purple',label:'紫色系',hex:'#8b5cf6'},
  {id:'light',label:'浅色 / 白',hex:'#f1f5f9'},
  {id:'dark',label:'深色 / 黑',hex:'#334155'},
];
const RATINGS=[{id:'all',label:'全部星级'},{id:'5',label:'★★★★★'},{id:'4',label:'★★★★ 以上'},{id:'3',label:'★★★ 以上'},{id:'2',label:'★★ 以上'},{id:'1',label:'★ 以上'},{id:'none',label:'未评星'}];
const SORTS=[{id:'new',label:'最近修改'},{id:'old',label:'最早修改'},{id:'name',label:'名称'},{id:'large',label:'文件最大'}];
const SIZES=[{id:'s',label:'小卡片',width:150},{id:'m',label:'中卡片',width:210},{id:'l',label:'大卡片',width:300}];
const MAX_TAGS=12,MAX_TAG=32;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const dict=()=>Object.create(null);

const isImage=ext=>IMAGE.has(String(ext||'').toLowerCase());
const kindOf=ext=>{const e=String(ext||'').toLowerCase();return e==='gif'||e==='svg'?e:'still';};
// Landscape, portrait or square (within 10%), or null while the size is unknown.
function shapeOf(w,h){
  if(!(w>0&&h>0))return null;
  const r=w/h;
  return r>1.1?'landscape':r<1/1.1?'portrait':'square';
}
function matchesShape(w,h,shape){
  if(!shape||shape==='all')return true;
  if(!(w>0&&h>0))return false;
  if(shape==='wide')return w/h>=1.65;
  if(shape==='long')return h/w>=1.85;
  return shapeOf(w,h)===shape;
}
function formatSize(bytes){
  const n=Math.max(0,Number(bytes)||0);
  if(n<1024)return `${n} B`;
  if(n<1024*1024)return `${Math.round(n/1024)} KB`;
  const mb=n/1024/1024;
  return `${mb<10?mb.toFixed(1):Math.round(mb)} MB`;
}

// Pure RGBA pixel analysis (from a small downsampled canvas): extracts up to 2–3 dominant colour
// families (so charts/UI with white backgrounds still match their accent hue) and up to 5 HEX swatches.
function rgbToHex(r,g,b){
  const h=n=>Math.max(0,Math.min(255,Math.round(n))).toString(16).padStart(2,'0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
function rgbToHsl(r,g,b){
  const rn=r/255,gn=g/255,bn=b/255,max=Math.max(rn,gn,bn),min=Math.min(rn,gn,bn),d=max-min,l=(max+min)/2;
  if(d===0)return [0,0,l];
  const s=d/(1-Math.abs(2*l-1));
  let h=max===rn?((gn-bn)/d)%6:max===gn?(bn-rn)/d+2:(rn-gn)/d+4;
  h=h*60;if(h<0)h+=360;
  return [h,s,l];
}
function hueBucket(h){
  if(h>=340||h<16)return 'red';
  if(h<42)return 'orange';
  if(h<70)return 'yellow';
  if(h<162)return 'green';
  if(h<200)return 'cyan';
  if(h<255)return 'blue';
  return 'purple';
}
function analyzePixels(rgba){
  if(!rgba||rgba.length<4)return {colors:[],palette:[]};
  const hueWeights=dict(),clusters=new Map();
  let opaque=0,chromatic=0,lightCount=0,darkCount=0;
  for(let i=0;i+3<rgba.length;i+=4){
    if(rgba[i+3]<96)continue;
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    opaque++;
    const [h,s,l]=rgbToHsl(r,g,b);
    if(s>=0.18&&l>=0.12&&l<=0.93){
      chromatic++;
      const bucket=hueBucket(h);
      hueWeights[bucket]=(hueWeights[bucket]||0)+(0.6+s);
    }else if(l<0.28)darkCount++;
    else if(l>0.78)lightCount++;
    const key=((r>>4)<<8)|((g>>4)<<4)|(b>>4);
    let c=clusters.get(key);
    if(!c){c={n:0,r:0,g:0,b:0,s:0};clusters.set(key,c);}
    c.n++;c.r+=r;c.g+=g;c.b+=b;c.s+=s;
  }
  if(!opaque)return {colors:[],palette:[]};
  const colors=Object.entries(hueWeights)
    .filter(([,w])=>w>=opaque*0.045)
    .sort((a,b)=>b[1]-a[1])
    .slice(0,2)
    .map(([k])=>k);
  if(darkCount>=opaque*0.42)colors.push('dark');
  else if(lightCount>=opaque*0.62&&chromatic<=opaque*0.38)colors.push('light');
  if(!colors.length)colors.push(darkCount>=lightCount?'dark':'light');

  const ranked=[...clusters.values()]
    .map(c=>({r:c.r/c.n,g:c.g/c.n,b:c.b/c.n,score:c.n*(1+(c.s/c.n)*0.85)}))
    .sort((a,b)=>b.score-a.score);
  const picked=[];
  for(const cand of ranked){
    if(picked.every(p=>Math.hypot(p.r-cand.r,p.g-cand.g,p.b-cand.b)>=38))picked.push(cand);
    if(picked.length>=5)break;
  }
  for(const cand of ranked){
    if(picked.length>=5)break;
    if(!picked.includes(cand))picked.push(cand);
  }
  const palette=[];
  for(const p of picked){
    const hex=rgbToHex(p.r,p.g,p.b);
    if(!palette.includes(hex))palette.push(hex);
  }
  return {colors,palette};
}

// Ratings (1–5) and tags per image path, kept in the plugin's data.
function emptyLibrary(){return {ratings:dict(),tags:dict()};}
// "a, b，c d" → ['a','b','c','d']: trimmed, no leading #, no repeats, at most 12 of 32 characters.
function parseTags(text){
  const out=[];
  for(const raw of String(text||'').split(/[\s,，、;；]+/)){
    const tag=raw.replace(/^#+/,'').slice(0,MAX_TAG);
    if(tag&&!out.includes(tag))out.push(tag);
    if(out.length>=MAX_TAGS)break;
  }
  return out;
}
function loadLibrary(raw){
  const lib=emptyLibrary();
  if(!raw||typeof raw!=='object')return lib;
  for(const [path,n] of Object.entries(raw.ratings||{}))if(path&&Number.isInteger(n)&&n>=1&&n<=5)lib.ratings[path]=n;
  for(const [path,list] of Object.entries(raw.tags||{})){
    const tags=Array.isArray(list)?parseTags(list.filter(t=>typeof t==='string').join(' ')):[];
    if(path&&tags.length)lib.tags[path]=tags;
  }
  return lib;
}
function setRating(lib,path,n){
  if(Number.isInteger(n)&&n>=1&&n<=5)lib.ratings[path]=n;else delete lib.ratings[path];
}
function setTags(lib,path,tags){
  const list=parseTags((tags||[]).join(' '));
  if(list.length)lib.tags[path]=list;else delete lib.tags[path];
}
// A file or a whole folder moved: its ratings and tags go with it (dropped if renamed to a non-image).
function renameInLibrary(lib,oldPath,newPath){
  const moved=path=>path===oldPath?newPath:path.startsWith(oldPath+'/')?newPath+path.slice(oldPath.length):null;
  const exactIsImage=isImage(String(newPath||'').split('.').pop());
  for(const table of [lib.ratings,lib.tags])for(const path of Object.keys(table)){
    const next=moved(path);
    if(next===null||next===path)continue;
    if(path===oldPath&&!exactIsImage){delete table[path];continue;}
    table[next]=table[path];delete table[path];
  }
}
function forgetInLibrary(lib,path){
  for(const table of [lib.ratings,lib.tags])for(const key of Object.keys(table))
    if(key===path||key.startsWith(path+'/'))delete table[key];
}

// Safe names and collision-free vault paths for pasted or dropped images.
function sanitizeImageName(rawName,fallbackExt='png',now=new Date()){
  const p=n=>String(n).padStart(2,'0');
  const stamp=`${now.getFullYear()}${p(now.getMonth()+1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const raw=String(rawName||'').trim();
  const dot=raw.lastIndexOf('.');
  let stem=dot>0?raw.slice(0,dot):raw,ext=(dot>0?raw.slice(dot+1):fallbackExt).toLowerCase();
  if(ext==='jpeg')ext='jpg';
  if(!isImage(ext))ext=isImage(fallbackExt)?String(fallbackExt).toLowerCase():'png';
  stem=stem.replace(/[/\\:*?"<>|\u0000-\u001f]+/g,'-').replace(/^\.+|\.+$/g,'').trim().slice(0,64);
  if(!stem||/^(?:image|blob|clipboard|pasted image)$/i.test(stem))stem=`素材-${stamp}`;
  return {stem,ext,name:`${stem}.${ext}`};
}
function cleanFolder(raw){
  const parts=String(raw||'').replace(/\\/g,'/').split('/').filter(Boolean);
  return parts.some(p=>p==='.'||p==='..')?'':parts.join('/');
}
function uniqueVaultPath(folder,fileName,exists){
  const dir=cleanFolder(folder);
  const dot=fileName.lastIndexOf('.'),stem=dot>0?fileName.slice(0,dot):fileName,ext=dot>0?fileName.slice(dot):'';
  for(let n=0;n<10000;n++){
    const leaf=n===0?`${stem}${ext}`:`${stem}-${n}${ext}`;
    const candidate=dir?`${dir}/${leaf}`:leaf;
    if(!exists(candidate))return candidate;
  }
  throw Error('同名图片过多，请重命名后重试。');
}

// Images referenced from notes: resolvedLinks is {note: {target: count}}. Returns
// {used: Set of image paths, refs: Map image → notes linking to it}.
function references(resolvedLinks){
  const used=new Set(),refs=new Map();
  for(const [note,targets] of Object.entries(resolvedLinks||{}))for(const target of Object.keys(targets||{})){
    if(!isImage(target.split('.').pop()))continue;
    used.add(target);
    if(!refs.has(target))refs.set(target,[]);
    refs.get(target).push(note);
  }
  return {used,refs};
}
// Files (TFile-like: path, basename, extension, stat, parent) → library items.
function makeItems(files,{lib=emptyLibrary(),used=new Set(),dims=new Map(),palettes=new Map()}={}){
  const items=[];
  for(const f of files){
    if(!isImage(f.extension))continue;
    const size=dims.get(f.path),pal=palettes.get(f.path);
    items.push({path:f.path,name:f.basename,ext:String(f.extension).toLowerCase(),folder:f.parent?.path&&f.parent.path!=='/'?f.parent.path:'',
      size:f.stat?.size||0,mtime:f.stat?.mtime||0,rating:own(lib.ratings,f.path)?lib.ratings[f.path]:0,
      tags:own(lib.tags,f.path)?lib.tags[f.path]:[],used:used.has(f.path),w:size?.w||0,h:size?.h||0,
      colors:pal?.colors||[],palette:pal?.palette||[]});
  }
  return items;
}

// What the left panel points at: everything, unused images, rated ones, a folder (and the
// folders under it) or a tag.
function inScope(item,scope){
  switch(scope?.kind){
    case 'unused':return !item.used;
    case 'rated':return item.rating>0;
    case 'folder':return !scope.value||item.folder===scope.value||item.folder.startsWith(scope.value+'/');
    case 'tag':return item.tags.includes(scope.value);
    default:return true;
  }
}
// Every word must appear in the name, the folder or a tag.
function matchesText(item,text){
  const words=String(text||'').toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length)return true;
  const hay=[item.name+'.'+item.ext,item.folder,...item.tags].join('\n').toLowerCase();
  return words.every(w=>hay.includes(w.replace(/^#/,'')));
}
function matches(item,f){
  if(!inScope(item,f.scope)||!matchesText(item,f.text))return false;
  if(f.type&&f.type!=='all'&&kindOf(item.ext)!==f.type)return false;
  if(f.shape&&f.shape!=='all'&&!matchesShape(item.w,item.h,f.shape))return false;
  if(f.color&&f.color!=='all'&&!(item.colors||[]).includes(f.color))return false;
  if(f.rating==='none')return !item.rating;
  if(f.rating&&f.rating!=='all')return item.rating>=Number(f.rating);
  return true;
}
const byName=(a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true})||a.path.localeCompare(b.path);
// Deterministic seeded Fisher-Yates shuffle so rating/tagging in roam mode never scrambles positions.
function shuffleItems(items,seed=1){
  const list=[...items];
  let s=(Number(seed)||1)>>>0;
  const rand=()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};
  for(let i=list.length-1;i>0;i--){
    const j=Math.floor(rand()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}
function sortItems(items,sort,seed=0){
  if(sort==='shuffle'||seed>0)return shuffleItems(items,seed||1);
  const list=[...items];
  if(sort==='name')return list.sort(byName);
  if(sort==='old')return list.sort((a,b)=>a.mtime-b.mtime||byName(a,b));
  if(sort==='large')return list.sort((a,b)=>b.size-a.size||byName(a,b));
  return list.sort((a,b)=>b.mtime-a.mtime||byName(a,b));
}
const filterItems=(items,f,seed=0)=>sortItems(items.filter(item=>matches(item,f)),f.sort,seed);

// Folders that hold images, nested, each with the number of images in it and below it.
function folderTree(items){
  const root={name:'',path:'',count:0,children:[]},index=new Map([['',root]]);
  const node=path=>{
    if(index.has(path))return index.get(path);
    const cut=path.lastIndexOf('/'),parent=node(cut<0?'':path.slice(0,cut));
    const made={name:path.slice(cut+1),path,count:0,children:[]};
    parent.children.push(made);index.set(path,made);return made;
  };
  for(const item of items){
    root.count++;
    if(!item.folder)continue;
    const parts=item.folder.split('/');
    for(let i=1;i<=parts.length;i++)node(parts.slice(0,i).join('/')).count++;
  }
  const order=n=>{n.children.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));n.children.forEach(order);return n;};
  return order(root);
}
function tagCounts(items){
  const counts=new Map();
  for(const item of items)for(const tag of item.tags)counts.set(tag,(counts.get(tag)||0)+1);
  return [...counts].map(([tag,count])=>({tag,count})).sort((a,b)=>b.count-a.count||a.tag.localeCompare(b.tag,'zh-CN'));
}

// Card height for a column width: the picture at its own proportions (4:3 while unknown;
// very tall or very wide pictures are cropped to between 2.5:1 and 1:2), plus the caption.
const CAPTION=52;
function cardHeight(item,width){
  const ratio=item.w>0&&item.h>0?Math.min(2,Math.max(.4,item.h/item.w)):.75;
  return width*ratio+CAPTION+(item.tags.length?22:0);
}
// Masonry: each card goes to the currently shortest column (the leftmost on a tie). heights
// carries on from earlier batches, so loading more never moves cards already placed.
function placeCards(items,heights,width,gap){
  return items.map(item=>{
    let col=0;
    for(let i=1;i<heights.length;i++)if(heights[i]<heights[col]-.5)col=i;
    heights[col]+=cardHeight(item,width)+gap;
    return col;
  });
}
function columnCount(width,card,gap){return Math.max(1,Math.floor((width+gap)/(card+gap)));}

module.exports={IMAGE,TYPES,SHAPES,COLORS,RATINGS,SORTS,SIZES,isImage,kindOf,shapeOf,matchesShape,formatSize,
  rgbToHex,analyzePixels,emptyLibrary,parseTags,loadLibrary,setRating,setTags,renameInLibrary,forgetInLibrary,
  sanitizeImageName,cleanFolder,uniqueVaultPath,references,makeItems,inScope,matches,shuffleItems,sortItems,filterItems,
  folderTree,tagCounts,cardHeight,placeCards,columnCount};

},
"features/dashboard-data.js":(module,exports,__awRequire)=>{
'use strict';
// Numbers behind the dashboard's charts and weekly review. Pure: data in, plain values out.
const Core=__awRequire("core.js");
const round1=n=>Math.round(n*10)/10;
const WEEKDAYS=['周一','周二','周三','周四','周五','周六','周日'];

// Daily score for the last n days with a trailing 7-day mean (earlier days feed the mean).
function trendSeries(data,now,n){
  const days=Core.lastDays(now,n+6),scores=days.map(d=>Core.dayScore(data.days[d]));
  return days.slice(6).map((date,i)=>({date,score:scores[i+6],avg:round1(scores.slice(i,i+7).reduce((a,b)=>a+b,0)/7)}));
}
// A round axis maximum split into four equal, readable steps (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^k).
function niceMax(value){
  if(!(value>0))return 4;
  const raw=value/4,p=10**Math.floor(Math.log10(raw));
  return [1,1.5,2,2.5,3,4,5,6,8,10].map(m=>m*p).find(step=>step>=raw-1e-9)*4;
}
// Catmull-Rom through the points as cubic Béziers; control points stay inside [top,bottom]
// so a smooth curve never dips below the zero line.
function smoothPath(points,top,bottom){
  if(!points.length)return '';
  const clamp=y=>round1(Math.min(bottom,Math.max(top,y)));
  let d=`M${round1(points[0].x)},${round1(points[0].y)}`;
  for(let i=0;i<points.length-1;i++){
    const p0=points[i-1]||points[i],p1=points[i],p2=points[i+1],p3=points[i+2]||p2;
    d+=` C${round1(p1.x+(p2.x-p0.x)/6)},${clamp(p1.y+(p2.y-p0.y)/6)} ${round1(p2.x-(p3.x-p1.x)/6)},${clamp(p2.y-(p3.y-p1.y)/6)} ${round1(p2.x)},${round1(p2.y)}`;
  }
  return d;
}
// Today against the mean of the active days before it within the range, plus optional daily goal.
function todayProgress(data,now,range){
  const today=data.days[Core.dayKey(now)];
  const goal=Math.max(0,Number(data.settings?.dailyGoal)||0);
  const before=Core.lastDays(Core.shiftDay(now,-1),range).map(d=>data.days[d]).filter(d=>Core.dayScore(d)>0);
  const mean=key=>before.length?round1(before.reduce((sum,d)=>sum+Core.metricValue(d,key),0)/before.length):null;
  const characters=today?.characters||0;
  return {
    score:Core.dayScore(today),characters,minutes:today?.minutes||0,focus:today?.focus||0,
    notes:today?.notes||0,tasks:today?.tasks||0,avgCharacters:mean('characters'),avgMinutes:mean('minutes'),
    dailyGoal:goal,goalRatio:goal>0?characters/goal:null,goalMet:goal>0&&characters>=goal,
  };
}
// The last six months, oldest first, from the monthly rows (newest first).
function monthBars(rows){
  const list=rows.slice(0,6).reverse(),best=Math.max(0,...list.map(r=>r.score));
  return list.map((r,i)=>({month:r.month,score:round1(r.score),active:r.active,ratio:best>0?r.score/best:0,current:i===list.length-1}));
}

function sumPeriod(data,dates,dailyGoal=0){
  const totals={score:0,characters:0,minutes:0,focus:0,notes:0,tasks:0,active:0,goalDays:0};
  for(const date of dates){
    const day=data.days[date],score=Core.dayScore(day);
    for(const {key} of Core.METRICS)totals[key]+=Core.metricValue(day,key);
    if(score>0)totals.active++;
    if(dailyGoal>0&&(day?.characters||0)>=dailyGoal)totals.goalDays++;
  }
  totals.score=round1(totals.score);
  return totals;
}

// Natural Monday–Sunday weekly review (weekOffset = 0 is current week, -1 is previous week, etc.).
// For the current ongoing week, week-over-week comparison uses the same elapsed weekday span so
// Monday morning is compared fairly against last Monday rather than all seven days of last week.
function weeklyReview(data,now=new Date(),weekOffset=0){
  const offset=Math.min(0,Math.trunc(Number(weekOffset)||0));
  const todayKey=Core.dayKey(now),weekday=(now.getDay()+6)%7;
  const thisMonday=Core.shiftDay(now,-weekday);
  const start=Core.shiftDay(thisMonday,offset*7);
  const dates=Array.from({length:7},(_,i)=>Core.dayKey(Core.shiftDay(start,i)));
  const prevDates=Array.from({length:7},(_,i)=>Core.dayKey(Core.shiftDay(start,i-7)));
  const compareLen=offset===0?weekday+1:7;
  const dailyGoal=Math.max(0,Number(data.settings?.dailyGoal)||0);

  const totals=sumPeriod(data,dates.slice(0,compareLen),dailyGoal);
  const prevTotals=sumPeriod(data,prevDates.slice(0,compareLen),dailyGoal);
  const deltas={};
  for(const {key} of Core.METRICS){
    const cur=totals[key],prev=prevTotals[key],diff=key==='score'?round1(cur-prev):cur-prev;
    deltas[key]={diff,pct:prev>0?Math.round((cur-prev)/prev*100):null};
  }

  const days=dates.map((date,i)=>{
    const d=data.days[date];
    return {
      date,weekday:WEEKDAYS[i],future:date>todayKey,isToday:date===todayKey,
      score:Core.dayScore(d),characters:d?.characters||0,minutes:d?.minutes||0,
      focus:d?.focus||0,notes:d?.notes||0,tasks:d?.tasks||0,
      goalMet:dailyGoal>0&&(d?.characters||0)>=dailyGoal,
    };
  });

  const fileMap=new Map(),folderMap=new Map();
  for(const date of dates){
    if(date>todayKey)continue;
    const files=data.days[date]?.files;
    if(!files)continue;
    for(const [path,chars] of Object.entries(files)){
      if(!(chars>0))continue;
      const cur=fileMap.get(path)||{path,name:path.split('/').pop().replace(/\.md$/i,''),folder:path.includes('/')?path.slice(0,path.lastIndexOf('/')):'笔记库根目录',characters:0,days:0};
      cur.characters+=chars;cur.days++;
      fileMap.set(path,cur);
      const fcur=folderMap.get(cur.folder)||{folder:cur.folder,characters:0,notes:new Set()};
      fcur.characters+=chars;fcur.notes.add(path);
      folderMap.set(cur.folder,fcur);
    }
  }
  const topFiles=[...fileMap.values()].sort((a,b)=>b.characters-a.characters||b.days-a.days||a.path.localeCompare(b.path));
  const topFolders=[...folderMap.values()].map(f=>({folder:f.folder,characters:f.characters,noteCount:f.notes.size}))
    .sort((a,b)=>b.characters-a.characters||b.noteCount-a.noteCount||a.folder.localeCompare(b.folder));

  return {
    weekOffset:offset,startDate:dates[0],endDate:dates[6],compareDays:compareLen,dailyGoal,
    totals,prevTotals,deltas,days,topFiles,topFolders,
  };
}

function formatWeeklyMarkdown(review){
  const fmt=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n);
  const deltaText=(key,unit)=>{
    const d=review.deltas[key];
    if(!d||d.diff===0)return '与上期持平';
    const sign=d.diff>0?'+':'';
    const pct=d.pct===null?'':`，${d.pct>0?'+':''}${d.pct}%`;
    return `较上期${review.compareDays<7?`同期（前 ${review.compareDays} 天）`:''} ${sign}${fmt(d.diff)} ${unit}${pct}`;
  };
  const t=review.totals;
  const lines=[
    `## 写作周报（${review.startDate} 至 ${review.endDate}）`,
    '',
    `- **贡献得分**：${fmt(t.score)} 分（${deltaText('score','分')}）`,
    `- **新增字数**：${fmt(t.characters)} 字（${deltaText('characters','字')}）`,
    `- **编辑 / 专注时长**：${fmt(t.minutes)} 分钟 / ${fmt(t.focus)} 分钟`,
    `- **新建笔记 / 完成任务**：${fmt(t.notes)} 篇 / ${fmt(t.tasks)} 项`,
    `- **活跃天数**：${t.active} / ${review.compareDays} 天${review.dailyGoal>0?`（达标 ${t.goalDays} 天，目标 ${fmt(review.dailyGoal)} 字/天）`:''}`,
  ];
  if(review.topFiles.length){
    lines.push('','### 本周重点笔记','');
    review.topFiles.slice(0,8).forEach((f,i)=>{
      lines.push(`${i+1}. **${f.name}**（\`${f.folder}\`）：+${fmt(f.characters)} 字 · 活跃 ${f.days} 天`);
    });
  }
  if(review.topFolders.length>1){
    lines.push('','### 目录投入分布','');
    for(const f of review.topFolders.slice(0,6)){
      lines.push(`- \`${f.folder}\`：+${fmt(f.characters)} 字（${f.noteCount} 篇笔记）`);
    }
  }
  return lines.join('\n')+'\n';
}

module.exports={trendSeries,niceMax,smoothPath,todayProgress,monthBars,weeklyReview,formatWeeklyMarkdown};

},
"features/workbench.js":(module,exports,__awRequire)=>{
'use strict';
const {ItemView,Menu,Notice,TFile,setIcon,getIcon}=require('obsidian');
const Core=__awRequire("core.js");
const Dash=__awRequire("features/dashboard-data.js");
const VIEW='algorithm-workbench';
const NAME='写作工作台';
// notebook-pen is a newer Lucide icon; older Obsidian builds fall back to pencil.
// Probed once: getIcon builds a throwaway SVG and Obsidian asks for the view icon often.
let probedIcon=null;
const viewIcon=()=>probedIcon??=(typeof getIcon==='function'&&!getIcon('notebook-pen')?'pencil':'notebook-pen');
let trendLabelSeq=0;
const WEEKS=53;
const number=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n);
const hours=minutes=>number(Math.round(minutes/6)/10);
const clockFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric'});
const fullDateFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'});
const TABS=[['board','看板视图'],['recent','最近笔记'],['monthly','月度汇总'],['weekly','周度复盘']];
const metricOf=key=>Core.METRICS.find(m=>m.key===key)||Core.METRICS[0];
// One companion hue per metric; cards, dots, tabs and the heatmap ramp all follow it.
const HUES={score:'tone-accent',characters:'tone-4',minutes:'tone-2',focus:'tone-3',notes:'tone-1',tasks:'tone-5'};
const tint=(node,hue)=>{node.style.setProperty('--aw-hue',`var(--ds-${hue})`);return node;};
function el(parent,tag,cls,text){
  const node=parent.ownerDocument.createElement(tag);
  if(cls)node.className=cls;
  if(text!==undefined)node.textContent=text;
  parent.appendChild(node);return node;
}
function button(parent,text,cls,fn){
  const node=el(parent,'button',cls,text);node.type='button';node.addEventListener('click',fn);return node;
}
function icon(parent,name,cls='aw-icon'){
  const node=el(parent,'span',cls);node.setAttribute('aria-hidden','true');setIcon(node,name);return node;
}
// Every module shares one header: icon tile, title and an optional pill badge.
function card(parent,{name,iconName,title,badge,hue='tone-accent'}){
  const section=tint(el(parent,'section',`aw-card aw-card-${name}`),hue);
  const head=el(section,'header','aw-card-head');
  icon(head,iconName,'aw-card-icon');
  const copy=el(head,'div','aw-card-copy');el(copy,'h2','aw-card-title',title);
  const pill=el(head,'span','aw-badge',badge);
  return {section,pill,body:el(section,'div','aw-panel')};
}
function stat(parent,label,value,unit,cls='',hue){
  const item=el(parent,'div','aw-stat'+(cls?' '+cls:''));
  if(hue)tint(item,hue);
  const caption=el(item,'span','aw-stat-label');
  if(hue)tint(el(caption,'i','aw-dot'),hue).setAttribute('aria-hidden','true');
  el(caption,'span','',label);
  const line=el(item,'div','aw-stat-value');const strong=el(line,'strong','',value);el(line,'span','aw-unit',unit);
  return strong;
}
const SVG='http://www.w3.org/2000/svg';
function svg(parent,tag,attrs={},text){
  const doc=parent.ownerDocument,node=doc.createElementNS?doc.createElementNS(SVG,tag):doc.createElement(tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  if(text!==undefined)node.textContent=text;
  parent.appendChild(node);return node;
}
const shortDate=key=>`${Number(key.slice(5,7))}/${Number(key.slice(8))}`;
function folderLabel(file){return file.parent?.path&&file.parent.path!=='/'?file.parent.path:'笔记库';}
function modifiedLabel(mtime,now=new Date()){
  const date=new Date(mtime),day=Core.dayKey(date);
  if(day===Core.dayKey(now))return `今天 ${clockFormat.format(date)}`;
  if(day===Core.dayKey(Core.shiftDay(now,-1)))return '昨天';
  return date.getFullYear()===now.getFullYear()?dateFormat.format(date):`${date.getFullYear()}年${dateFormat.format(date)}`;
}
function overview(data,now=new Date()){
  const s=Core.summary(data,now,data.settings.range);
  return {score:number(s.score),characters:number(s.characters),active:number(s.active),
    streak:number(Core.currentStreak(data,now)),minutes:hours(s.minutes),focus:hours(s.focus),longest:s.longest};
}
// Spreadsheet apps evaluate cells starting with =, +, - or @ as formulas; a leading apostrophe
// keeps text literal, while commas, quotes and line breaks are RFC 4180 quoted.
function csvCell(value){
  if(typeof value==='number'&&Number.isFinite(value))return String(value);
  let text=String(value??'');
  if(/^[=+\-@\t\r]/.test(text))text="'"+text;
  return /[",\r\n]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;
}
function csv(data){
  const rows=[['日期','贡献分','新增字数','编辑分钟','专注分钟','新建笔记','完成任务']];
  for(const date of Object.keys(data.days).sort()){
    const day=data.days[date];rows.push([date,Core.dayScore(day),...Core.METRICS.slice(1).map(m=>Core.metricValue(day,m.key))]);
  }
  return '\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\n')+'\n';
}
function months(data,now=new Date()){
  const list=[];
  for(let i=11;i>=0;i--){const d=new Date(now.getFullYear(),now.getMonth()-i,1);list.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);}
  const rows=new Map(list.map(m=>[m,{month:m,score:0,characters:0,minutes:0,focus:0,notes:0,tasks:0,active:0}]));
  for(const [date,day] of Object.entries(data.days)){
    const row=rows.get(date.slice(0,7));if(!row)continue;
    for(const {key} of Core.METRICS)row[key]+=Core.metricValue(day,key);
    if(Core.dayScore(day)>0)row.active++;
  }
  return [...rows.values()].reverse();
}

class WorkbenchView extends ItemView{
  constructor(leaf,plugin){super(leaf);this.plugin=plugin;this.lastToday=Core.dayKey();this.selectedDate=this.lastToday;this.tab='board';this.weekOffset=0;this.creatingNote=false;this.exportingCsv=false;}
  syncToday(){
    const today=Core.dayKey();
    if(this.lastToday&&today!==this.lastToday){
      if(this.selectedDate===this.lastToday)this.selectedDate=today;
      this.lastToday=today;
    }
  }
  getViewType(){return VIEW;}
  getDisplayText(){return NAME;}
  getIcon(){return viewIcon();}
  async onOpen(){this.render();}
  async onClose(){
    this.contentEl.replaceChildren();this.dayEl=null;this.recentEl=null;
    this.heatCells=null;this.statNumbers=null;this.longestEl=null;this.liveParts=[];this.renderStamp=null;this.recentStamp=null;this.dayStamp=null;
  }
  stamp(){return [Core.dayKey(),JSON.stringify(this.plugin.data.settings),this.plugin.saveError,this.plugin.folderNotes?.getFolder()?.path??'',this.tab==='weekly'?`weekly:${this.weekOffset}`:this.tab].join('|');}
  daySignature(){
    const day=this.plugin.data.days[this.selectedDate],records=day?.files||{};
    return this.selectedDate+'|'+JSON.stringify(day||null)+'|'+(this.ranked||[]).join()+'|'+JSON.stringify(Object.keys(records).map(path=>this.app.vault.getAbstractFileByPath(path) instanceof TFile));
  }
  refresh(){
    if(this.contentEl.getClientRects().length===0)return;
    this.syncToday();
    if(this.renderStamp!==this.stamp()||this.tab==='monthly'||this.tab==='weekly'){this.render();return;}
    if(this.statNumbers){
      const values=overview(this.plugin.data);
      for(const [key,node] of this.statNumbers)if(node.textContent!==values[key])node.textContent=values[key];
      if(this.longestEl)this.longestEl.textContent=`最长连续 ${values.longest} 天`;
    }
    for(const part of this.liveParts||[]){const value=part.read(),key=JSON.stringify(value);if(key!==part.stamp){part.stamp=key;part.draw(value);}}
    if(this.heatCells)this.paintHeat();
    const files=Core.recentFiles(this.app.vault.getMarkdownFiles(),this.plugin.data.settings);
    if(this.recentEl&&this.recentStamp!==JSON.stringify(files.map(f=>[f.path,f.stat.mtime])))this.renderRecent(files);
    if(this.dayEl&&this.dayStamp!==this.daySignature())this.renderDay();
  }
  render(){
    this.syncToday();
    const active=this.contentEl.ownerDocument.activeElement;
    const focusDate=active?.dataset?.awDate,focusKey=active?.dataset?.awFocus;
    const scrollTop=this.contentEl.scrollTop;
    const heatScroll=this.contentEl.querySelector('.aw-heat-scroll')?.scrollLeft;
    this.contentEl.replaceChildren();this.contentEl.classList.add('aw-view');
    this.statNumbers=null;this.longestEl=null;this.heatCells=null;this.dayEl=null;this.recentEl=null;this.liveParts=[];
    const data=this.plugin.data,settings=data.settings;
    const root=el(this.contentEl,'div','aw-page');
    this.renderHero(root);
    if(!settings.tracking)el(root,'p','aw-notice','活动统计已暂停，可在插件设置中恢复。');
    if(this.plugin.saveError)el(root,'p','aw-notice','统计暂未保存成功，请检查磁盘空间或权限；插件会重试。').setAttribute('role','status');
    // The board is a bento grid of modules; the other views stack full-width cards.
    const board=this.tab==='board';
    const stack=el(root,'div',board?'aw-bento':'aw-stack');
    let heatWrap=null;
    if(board){
      this.renderKpis(stack);this.renderToday(stack);this.renderTrend(stack);
      heatWrap=this.renderPulse(stack);
      this.dayEl=el(stack,'div','aw-day-slot');this.renderDay();
      this.renderMonths(stack);this.renderRecentCard(stack,Math.min(settings.recentLimit,5));
    }else if(this.tab==='recent')this.renderRecentCard(stack,settings.recentLimit);
    else if(this.tab==='weekly')this.renderWeekly(stack);
    else this.renderMonthly(stack);
    this.renderStamp=this.stamp();this.contentEl.scrollTop=scrollTop;
    if(heatWrap)heatWrap.scrollLeft=heatScroll??heatWrap.scrollWidth;
    if(focusDate)this.heatCells?.get(focusDate)?.focus({preventScroll:true});
    else if(focusKey)this.contentEl.querySelector(`[data-aw-focus="${focusKey}"]`)?.focus({preventScroll:true});
  }
  renderHero(root){
    const settings=this.plugin.data.settings;
    const hero=el(root,'header','aw-hero');
    const bar=el(hero,'div','aw-hero-bar'),brand=el(bar,'div','aw-brand');
    icon(brand,viewIcon(),'aw-brand-mark');el(brand,'h1','aw-title',NAME);
    const tabs=el(bar,'nav','aw-tabs');tabs.setAttribute('aria-label','视图');
    for(const [key,label] of TABS){
      const tab=button(tabs,label,'aw-tab',()=>{if(this.tab!==key){this.tab=key;this.render();}});
      tab.dataset.awFocus='tab-'+key;tab.setAttribute('aria-pressed',String(this.tab===key));
    }
    const tools=el(hero,'div','aw-toolbar');
    const range=button(tools,'','aw-chip',event=>this.chooseRange(event));range.dataset.awFocus='range';
    el(range,'span','aw-chip-key','时间:');el(range,'span','',`最近 ${settings.range} 天`);icon(range,'chevron-down','aw-chip-icon');
    const create=button(tools,'','aw-chip aw-new-note',()=>this.newNote());icon(create,'plus','aw-chip-icon');el(create,'span','','新建笔记');
    const folder=this.plugin.folderNotes?.getFolder();
    create.title=folder?`在 ${folder.path==='/'?'笔记库根目录':folder.path} 中新建`:'按 Obsidian 当前的新建笔记设置创建';
    button(tools,'复制本周周报','aw-chip aw-copy-weekly',()=>void this.copyWeekly(0));
    button(tools,'导出全量 CSV','aw-chip aw-export',()=>this.exportCSV());
    const refresh=button(tools,'刷新','aw-chip aw-refresh',()=>this.render());refresh.setAttribute('aria-label','刷新看板');
  }
  chooseRange(event){
    const settings=this.plugin.data.settings;
    const choose=value=>{if(settings.range===value)return;settings.range=value;this.plugin.changed();this.render();};
    if(typeof Menu!=='function'){choose(Core.RANGES[(Core.RANGES.indexOf(settings.range)+1)%Core.RANGES.length]);return;}
    const menu=new Menu();
    for(const value of Core.RANGES)menu.addItem(item=>item.setTitle(`最近 ${value} 天`).setChecked(settings.range===value).onClick(()=>choose(value)));
    if(event?.clientX===0&&event?.clientY===0&&typeof event.currentTarget?.getBoundingClientRect==='function'&&typeof menu.showAtPosition==='function'){
      const r=event.currentTarget.getBoundingClientRect();
      menu.showAtPosition({x:Math.round(r.left),y:Math.round(r.bottom+4)});
      return;
    }
    menu.showAtMouseEvent(event);
  }
  // A part that redraws itself on refresh() whenever the value read() returns changes.
  // read() runs once per check and its value goes straight to draw().
  live(read,draw){const value=read(),part={read,stamp:JSON.stringify(value),draw};this.liveParts.push(part);draw(value);return part;}
  renderKpis(stack){
    const data=this.plugin.data,values=overview(data);this.statNumbers=new Map();
    const kpis=[
      {key:'score',label:'累计贡献分',unit:'分',iconName:'sparkles',badge:`近 ${data.settings.range} 天`,foot:['active','活跃天数','天']},
      {key:'characters',label:'新增字数',unit:'字',iconName:'pen-line',badge:`最长连续 ${values.longest} 天`,foot:['streak','当前连续','天'],longest:true},
      {key:'minutes',label:'编辑时长',unit:'小时',iconName:'clock',badge:'',foot:['focus','深度专注','小时']},
    ];
    for(const k of kpis){
      const box=tint(el(stack,'section',`aw-kpi aw-kpi-${k.key}`),HUES[k.key]);
      el(box,'i','aw-kpi-glow').setAttribute('aria-hidden','true');
      const head=el(box,'header','aw-kpi-head');icon(head,k.iconName,'aw-kpi-icon');el(head,'h2','aw-kpi-label',k.label);
      const pill=el(head,'span','aw-badge',k.badge);if(k.longest)this.longestEl=pill;
      const line=el(box,'div','aw-kpi-value');this.statNumbers.set(k.key,el(line,'strong','',values[k.key]));el(line,'span','aw-unit',k.unit);
      const [fk,fl,fu]=k.foot,foot=el(box,'div','aw-kpi-foot');
      el(foot,'span','',fl);this.statNumbers.set(fk,el(foot,'strong','',values[fk]));el(foot,'span','',fu);
    }
  }
  renderToday(stack){
    const c=card(stack,{name:'today',iconName:'sun',title:'今日进度',badge:'',hue:'tone-accent'});
    const box=el(c.body,'div','aw-today'),range=this.plugin.data.settings.range;
    const read=()=>Dash.todayProgress(this.plugin.data,new Date(),range);
    this.live(read,t=>{
      c.pill.textContent=`${number(t.score)} 分`;box.replaceChildren();
      const charTarget=t.dailyGoal>0?t.dailyGoal:t.avgCharacters;
      const charRatio=charTarget?t.characters/charTarget:0;
      const minRatio=t.avgMinutes?t.minutes/t.avgMinutes:0;
      for(const [key,label,value,target,ratio,unit] of [
        ['characters','新增字数',t.characters,t.dailyGoal>0?t.dailyGoal:0,charRatio,'字'],
        ['minutes','编辑时长',t.minutes,0,minRatio,'分钟'],
      ]){
        const row=tint(el(box,'div','aw-progress-row'),HUES[key]),top=el(row,'div','aw-progress-top');
        el(top,'span','aw-progress-label',label);
        const v=el(top,'span','aw-progress-value');el(v,'strong','',number(value));
        el(v,'span','aw-unit',target>0?`/ ${number(target)} ${unit}`:unit);
        const bar=el(row,'div','aw-progress');bar.setAttribute('role','presentation');
        el(bar,'i').style.setProperty('--aw-progress',String(Math.min(1,ratio)));
      }
      const foot=el(box,'div','aw-today-foot');
      for(const [label,value,unit] of [['专注',t.focus,'分钟'],['新建',t.notes,'篇'],['任务',t.tasks,'项']]){
        const item=el(foot,'span','aw-today-item');el(item,'span','',label);el(item,'strong','',number(value));el(item,'span','',unit);
      }
    });
    const create=button(c.body,'','aw-primary',()=>this.newNote());create.dataset.awFocus='today-new';
    icon(create,'plus','aw-chip-icon');el(create,'span','','新建笔记');
  }
  renderTrend(stack){
    const range=this.plugin.data.settings.range,n=range<=30?30:90;
    const c=card(stack,{name:'trend',iconName:'trending-up',title:'活跃趋势',badge:'',hue:HUES.score});
    const legend=el(c.body,'div','aw-chart-legend');
    for(const [cls,text] of [['aw-key-bar','每日贡献分'],['aw-key-line','7 日均线']]){
      const key=el(legend,'span','aw-key');el(key,'i',cls).setAttribute('aria-hidden','true');el(key,'span','',text);
    }
    const plot=el(c.body,'div','aw-trend-plot');
    const read=()=>Dash.trendSeries(this.plugin.data,new Date(),n);
    this.live(read,series=>{plot.replaceChildren();this.drawTrend(plot,series,c.pill);});
  }
  drawTrend(plot,series,pill){
    const W=640,H=220,L=34,R=10,T=16,B=192,n=series.length,step=(W-L-R)/(n-1);
    const peak=series.reduce((best,d)=>d.score>best.score?d:best,series[0]);
    const max=Dash.niceMax(Math.max(peak.score,...series.map(d=>d.avg)));
    const x=i=>L+i*step,y=v=>B-v/max*(B-T);
    pill.textContent=peak.score>0?`峰值 ${number(peak.score)} 分`:'暂无活动';
    // Use aria-labelledby -> <desc> instead of aria-label on <svg>: Obsidian's global [aria-label]
    // tooltip handler calls target.isShown(), which only exists on HTMLElement (not SVGElement).
    const labelId=`aw-trend-label-${++trendLabelSeq}`;
    const chart=svg(plot,'svg',{class:'aw-trend',viewBox:`0 0 ${W} ${H}`,role:'img','aria-labelledby':labelId});
    svg(chart,'desc',{id:labelId},`最近 ${n} 天每日贡献分，峰值 ${number(peak.score)} 分（${peak.date}），今天 ${number(series[n-1].score)} 分`);
    const grid=svg(chart,'g',{class:'aw-trend-grid'});
    for(let k=0;k<=4;k++){const v=max*k/4,yy=y(v);svg(grid,'line',{x1:L,x2:W-R,y1:yy,y2:yy});svg(grid,'text',{x:L-8,y:yy+4,'text-anchor':'end'},number(v));}
    const every=Math.ceil(n/6);
    for(let i=n-1;i>=0;i-=every){if(x(i)<L+18)break;svg(grid,'text',{x:x(i),y:H-8,'text-anchor':i===n-1?'end':'middle'},i===n-1?'今天':shortDate(series[i].date));}
    // Daily values as thin columns; the 7-day mean is the smooth line that carries the trend.
    const bars=svg(chart,'g',{class:'aw-trend-bars'}),bw=Math.max(1.5,Math.min(8,step-2));
    series.forEach((d,i)=>{if(d.score>0)svg(bars,'rect',{x:x(i)-bw/2,y:y(d.score),width:bw,height:B-y(d.score),rx:Math.min(2,bw/2)});});
    const line=Dash.smoothPath(series.map((d,i)=>({x:x(i),y:y(d.avg)})),T,B);
    svg(chart,'path',{class:'aw-trend-area',d:`${line} L${x(n-1)},${B} L${L},${B} Z`});
    svg(chart,'path',{class:'aw-trend-line',d:line});
    if(peak.score>0){
      const i=series.indexOf(peak),px=x(i),py=y(peak.score);
      svg(chart,'circle',{class:'aw-trend-peak',cx:px,cy:py-4,r:3});
      svg(chart,'text',{class:'aw-trend-peak-label',x:Math.min(W-R,Math.max(L,px)),y:Math.max(12,py-12),'text-anchor':px>W-60?'end':px<L+40?'start':'middle'},`峰值 ${number(peak.score)}`);
    }
    // Hover: a crosshair per day plus one HTML tooltip.
    const hits=svg(chart,'g',{class:'aw-trend-hits'});
    const tip=el(plot,'div','aw-tip');tip.setAttribute('aria-hidden','true');
    series.forEach((d,i)=>{
      const g=svg(hits,'g',{class:'aw-trend-hit'});
      svg(g,'rect',{x:x(i)-step/2,y:T,width:step,height:B-T,'data-aw-index':i});
      svg(g,'line',{x1:x(i),x2:x(i),y1:T,y2:B});svg(g,'circle',{cx:x(i),cy:y(d.avg),r:4.5});
    });
    const show=i=>{
      const d=series[i];if(!d)return;tip.replaceChildren();
      el(tip,'span','aw-tip-date',d.date);
      const a=el(tip,'span','aw-tip-row');el(a,'i','aw-key-bar');el(a,'span','',`贡献分 ${number(d.score)}`);
      const b=el(tip,'span','aw-tip-row');el(b,'i','aw-key-line');el(b,'span','',`7 日均 ${number(d.avg)}`);
      tip.style.setProperty('--aw-x',String(x(i)/W));tip.classList.add('is-shown');plot.dataset.awHover=String(i);
    };
    hits.addEventListener('pointerover',event=>{
      const i=Number(event.target.getAttribute?.('data-aw-index'));if(Number.isInteger(i))show(i);
    });
    hits.addEventListener('pointerleave',()=>{tip.classList.remove('is-shown');delete plot.dataset.awHover;});
    // A live redraw while typing keeps the day under the pointer on show.
    if(plot.dataset.awHover!==undefined)show(Number(plot.dataset.awHover));
  }
  renderMonths(stack){
    const c=card(stack,{name:'months',iconName:'calendar-range',title:'月度贡献',badge:'',hue:HUES.score});
    const read=()=>Dash.monthBars(months(this.plugin.data));
    this.live(read,bars=>{
      const current=bars[bars.length-1];c.body.replaceChildren();
      c.pill.textContent=`本月 ${current.active} 天活跃`;
      const chart=el(c.body,'div','aw-bars');chart.setAttribute('role','list');
      for(const b of bars){
        const label=`${b.month.slice(0,4)}年${Number(b.month.slice(5))}月 · 贡献分 ${number(b.score)} · 活跃 ${b.active} 天`;
        const col=el(chart,'div','aw-bar-col'+(b.current?' is-current':''));col.setAttribute('role','listitem');col.title=label;col.setAttribute('aria-label',label);
        el(col,'span','aw-bar-value',number(b.score));
        const track=el(col,'div','aw-bar-track');el(track,'i','aw-bar-fill'+(b.score>0?'':' is-empty')).style.setProperty('--aw-bar',String(b.ratio));
        el(col,'span','aw-bar-label',`${Number(b.month.slice(5))}月`);
      }
    });
  }
  renderPulse(stack){
    const data=this.plugin.data,settings=data.settings,metric=metricOf(settings.metric);
    const c=card(stack,{name:'pulse',iconName:'calendar-days',title:'年度活跃热力图',badge:'',hue:HUES[metric.key]});
    this.activeEl=c.pill;
    const tabs=el(c.body,'div','aw-segment');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','热力图指标');
    for(const m of Core.METRICS){
      const tab=tint(button(tabs,'','aw-segment-item',()=>{if(settings.metric===m.key)return;settings.metric=m.key;this.plugin.changed();this.render();}),HUES[m.key]);
      el(tab,'i','aw-dot').setAttribute('aria-hidden','true');el(tab,'span','',m.label);
      tab.dataset.awFocus='metric-'+m.key;tab.setAttribute('aria-pressed',String(settings.metric===m.key));
    }
    const heatWrap=el(c.body,'div','aw-heat-scroll'),heat=el(heatWrap,'div','aw-heatmap');heat.style.setProperty('--aw-weeks',String(WEEKS));
    const grid=el(heat,'div','aw-grid');grid.setAttribute('role','group');grid.setAttribute('aria-label','活跃日历，方向键移动，回车选择日期');
    const days=Core.calendarDays(new Date(),WEEKS),today=Core.dayKey();let previousMonth='',lastLabelWeek=-2;
    this.heatCells=new Map();this.calendar=days;
    for(let week=0;week<WEEKS;week++){
      const column=el(grid,'div','aw-week'),month=days[week*7].slice(0,7);
      let monthLabel='';
      if(month!==previousMonth){
        if(week-lastLabelWeek>=2){monthLabel=`${Number(month.slice(5))}月`;lastLabelWeek=week;}
        else if(week===1&&grid.firstChild?.firstChild){
          grid.firstChild.firstChild.textContent='';
          monthLabel=`${Number(month.slice(5))}月`;lastLabelWeek=week;
        }
        previousMonth=month;
      }
      el(column,'span','aw-month',monthLabel);
      for(let row=0;row<7;row++){
        const date=days[week*7+row];
        const cell=button(column,'','aw-cell',()=>{
          this.selectedDate=date;
          for(const [day,node] of this.heatCells){node.setAttribute('aria-pressed',String(day===date));node.tabIndex=day===date?0:-1;}
          this.renderDay();
        });
        cell.dataset.awDate=date;cell.setAttribute('aria-pressed',String(date===this.selectedDate));
        cell.tabIndex=date===(days.includes(this.selectedDate)?this.selectedDate:today)?0:-1;
        cell.disabled=date>today;this.heatCells.set(date,cell);
      }
    }
    grid.addEventListener('keydown',event=>{
      const offset={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[event.key];
      if(offset===undefined||!event.target.dataset.awDate)return;
      event.preventDefault();const date=days[days.indexOf(event.target.dataset.awDate)+offset],target=this.heatCells.get(date);
      if(target&&!target.disabled){event.target.tabIndex=-1;target.tabIndex=0;target.focus();}
    });
    const caption=el(c.body,'div','aw-heat-caption');
    const legend=el(caption,'span','aw-legend');el(legend,'span','','少');
    for(let level=0;level<=4;level++)el(legend,'i',`aw-level-${level}`).setAttribute('aria-hidden','true');
    el(legend,'span','','多');
    this.paintHeat();return heatWrap;
  }
  // Recolour in place; personal quartiles move as new activity arrives.
  paintHeat(){
    const data=this.plugin.data,metric=metricOf(data.settings.metric),today=Core.dayKey();
    const windowDays=Core.lastDays(new Date(),data.settings.range),from=windowDays[0];
    const values=windowDays.map(d=>Core.metricValue(data.days[d],metric.key));
    this.ranked=Core.activeValues(values);
    this.activeEl.textContent=`${values.filter(v=>v>0).length} 天活跃`;
    const started=metric.key==='characters'?data.started:data.activityStarted;
    for(const [date,cell] of this.heatCells){
      const value=Core.metricValue(data.days[date],metric.key),future=date>today,untracked=date<started;
      const cls=`aw-cell aw-level-${Core.intensity(value,this.ranked)}${date<from||future?' aw-out':''}${untracked&&!value?' aw-untracked':''}`;
      if(cell.className!==cls)cell.className=cls;
      const label=`${date} · ${future?'未来日期':untracked&&!value?'启用前，无记录':`${metric.label} ${number(value)} ${metric.unit}`}`;
      if(cell.title!==label){cell.title=label;cell.setAttribute('aria-label',label);}
    }
  }
  renderDay(){
    if(!this.dayEl)return;
    this.dayEl.replaceChildren();this.dayStamp=this.daySignature();
    const data=this.plugin.data,day=data.days[this.selectedDate],score=Core.dayScore(day);
    const date=new Date(this.selectedDate+'T12:00:00');
    const c=card(this.dayEl,{name:'day',iconName:'file-text',title:`${fullDateFormat.format(date)} 明细`,badge:`${number(score)} 分`,hue:'tone-1'});
    c.section.querySelector('.aw-card-title').title=this.selectedDate;
    const row=el(c.body,'div','aw-stats aw-stats-compact');
    stat(row,'贡献得分',number(score),'分','',HUES.score);
    stat(row,'新增字数',number(day?.characters||0),'字','',HUES.characters);
    stat(row,'编辑时长',number(day?.minutes||0),'分钟','',HUES.minutes);
    stat(row,'新建笔记',number(day?.notes||0),'篇','',HUES.notes);
    stat(row,'完成任务',number(day?.tasks||0),'项','',HUES.tasks);
    const entries=Object.entries(day?.files||{}).sort((a,b)=>b[1]-a[1]);
    if(!entries.length){el(c.body,'p','aw-empty','暂无记录');return;}
    const list=el(c.body,'div','aw-day-list');
    for(const [path,count] of entries){
      const file=this.app.vault.getAbstractFileByPath(path),exists=file instanceof TFile;
      const row=button(list,'','aw-day-row',()=>this.openFile(path));row.disabled=!exists;row.title=exists?path:`${path}（已移除）`;
      icon(row,'file-text','aw-row-icon');el(row,'span','aw-day-name',exists?file.basename:path);el(row,'span','aw-day-count',`+${number(count)} 字`);
      row.setAttribute('aria-label',`${exists?file.basename:path}，新增 ${number(count)} 字${exists?'':'，文件已移除'}`);
    }
  }
  renderRecentCard(stack,limit){
    const c=card(stack,{name:'recent',iconName:'history',title:'继续编辑',badge:'',hue:'tone-2'});
    this.recentEl=c.body;this.recentPill=c.pill;this.recentLimit=limit;
    this.renderRecent(Core.recentFiles(this.app.vault.getMarkdownFiles(),this.plugin.data.settings));
  }
  renderRecent(files){
    if(!this.recentEl)return;
    const area=this.recentEl;area.replaceChildren();
    this.recentStamp=JSON.stringify(files.map(f=>[f.path,f.stat.mtime]));
    const shown=files.slice(0,this.recentLimit);this.recentPill.textContent=`${shown.length} 篇`;
    if(!shown.length){el(area,'p','aw-empty','暂无笔记');return;}
    const list=el(area,'div','aw-file-list');
    shown.forEach((file,i)=>{
      const row=button(list,'',i===0?'aw-file-row aw-file-latest':'aw-file-row',()=>this.openFile(file.path));row.title=file.path;
      if(i===0)row.setAttribute('aria-label',`继续编辑：${file.basename}`);
      icon(row,'file-text','aw-row-icon');
      const info=el(row,'span','aw-file-info');el(info,'span','aw-file-name',file.basename);
      el(info,'span','aw-file-path',folderLabel(file));
      const time=el(row,'time','aw-file-time',modifiedLabel(file.stat.mtime));time.dateTime=new Date(file.stat.mtime).toISOString();
      if(i===0)icon(row,'arrow-up-right','aw-row-open');
    });
  }
  renderMonthly(stack){
    const rows=months(this.plugin.data),best=Math.max(1,...rows.map(r=>r.score));
    const c=card(stack,{name:'monthly',iconName:'table',title:'月度汇总',badge:`${rows.filter(r=>r.active).length} 个月活跃`,hue:'tone-3'});
    const wrap=el(c.body,'div','aw-table-scroll'),table=el(wrap,'table','aw-table');
    const head=el(el(table,'thead'),'tr');
    for(const label of ['月份','贡献分','','新增字数','活跃天数','编辑时长','深度专注','新建笔记','完成任务'])el(head,'th','',label);
    const body=el(table,'tbody');
    for(const r of rows){
      const tr=el(body,'tr',r.active?'':'aw-row-idle');
      el(tr,'td','aw-month-name',`${r.month.slice(0,4)}年${Number(r.month.slice(5))}月`);
      const cells=[number(Math.round(r.score*10)/10),'',number(r.characters),`${r.active} 天`,`${hours(r.minutes)} 时`,`${hours(r.focus)} 时`,number(r.notes),number(r.tasks)];
      cells.forEach((value,i)=>{
        const td=el(tr,'td',i===1?'aw-bar-cell':'',r.active||i===1?value:'—');
        if(i===1&&r.active)el(td,'span','aw-bar').style.setProperty('--aw-bar',String(r.score/best));
      });
    }
  }
  renderWeekly(stack){
    const review=Dash.weeklyReview(this.plugin.data,new Date(),this.weekOffset);
    const c=card(stack,{name:'weekly',iconName:'calendar-range',title:`周度复盘 · ${review.startDate} 至 ${review.endDate}`,badge:`${number(review.totals.score)} 分`,hue:'tone-accent'});
    const nav=el(c.body,'div','aw-week-nav');
    const prevBtn=button(nav,'上一周','aw-chip aw-week-prev',()=>{this.weekOffset-=1;this.render();});prevBtn.dataset.awFocus='week-prev';
    if(this.weekOffset<0){
      const curBtn=button(nav,'回到本周','aw-chip aw-week-now',()=>{this.weekOffset=0;this.render();});curBtn.dataset.awFocus='week-now';
    }
    const nextBtn=button(nav,'下一周','aw-chip aw-week-next',()=>{if(this.weekOffset<0){this.weekOffset+=1;this.render();}});
    nextBtn.disabled=this.weekOffset>=0;nextBtn.dataset.awFocus='week-next';
    const copyBtn=button(nav,'复制 Markdown 周报','aw-chip aw-week-copy',()=>void this.copyWeekly(this.weekOffset));
    copyBtn.dataset.awFocus='week-copy';

    const row=el(c.body,'div','aw-stats aw-week-stats');
    const items=[
      ['score','贡献得分',number(review.totals.score),'分','分'],
      ['characters','新增字数',number(review.totals.characters),'字','字'],
      ['minutes','编辑时长',number(review.totals.minutes),'分钟','分钟'],
      ['focus','深度专注',number(review.totals.focus),'分钟','分钟'],
      ['notes','新建笔记',number(review.totals.notes),'篇','篇'],
      ['tasks','完成任务',number(review.totals.tasks),'项','项'],
    ];
    for(const [key,label,val,unit,deltaUnit] of items){
      const strong=stat(row,label,val,unit,'',HUES[key]),cell=strong.parentElement.parentElement;
      const d=review.deltas[key];
      const delta=d.diff===0?'持平':`${d.diff>0?'+':''}${number(d.diff)} ${deltaUnit}${d.pct===null?'':` · ${d.pct>0?'+':''}${d.pct}%`}`;
      el(cell,'div','aw-stat-delta'+(d.diff>0?' is-up':d.diff<0?' is-down':''),delta);
    }

    const strip=el(c.body,'div','aw-week-strip'),maxScore=Math.max(1,...review.days.map(d=>d.score));
    for(const d of review.days){
      const col=button(strip,'','aw-week-day'+(d.isToday?' is-today':'')+(d.future?' is-future':''),()=>{
        if(d.future)return;
        this.selectedDate=d.date;this.tab='board';this.render();
      });
      col.disabled=d.future;
      col.title=d.future?d.date:`${d.date} · ${number(d.characters)} 字`;
      el(col,'span','aw-week-day-val',d.future?'—':number(d.characters)+' 字');
      const track=el(col,'span','aw-week-day-track');
      const fill=el(track,'i','aw-week-day-fill'+(d.score>0?'':' is-empty')+(d.goalMet?' is-goal-met':''));
      fill.style.setProperty('--aw-bar',String(d.future?0:d.score/maxScore));
      el(col,'span','aw-week-day-name',d.isToday?`${d.weekday} · 今`:d.weekday);
    }

    const cols=el(c.body,'div','aw-week-columns');
    const filesBox=el(cols,'div','aw-week-col');
    el(filesBox,'h3','aw-week-heading','重点笔记');
    if(!review.topFiles.length)el(filesBox,'p','aw-empty','暂无记录');
    else{
      const list=el(filesBox,'div','aw-day-list aw-week-list');
      for(const item of review.topFiles.slice(0,8)){
        const file=this.app.vault.getAbstractFileByPath(item.path),exists=file instanceof TFile;
        const r=button(list,'','aw-day-row',()=>this.openFile(item.path));r.disabled=!exists;
        r.title=exists?item.path:`${item.path}（已移除）`;
        icon(r,'file-text','aw-row-icon');
        el(r,'span','aw-day-name',exists?file.basename:item.name);
        el(r,'span','aw-day-count',`+${number(item.characters)} 字 · ${item.days} 天`);
      }
    }
    const folderBox=el(cols,'div','aw-week-col');
    el(folderBox,'h3','aw-week-heading','目录分布');
    if(!review.topFolders.length)el(folderBox,'p','aw-empty','暂无数据');
    else{
      const topChars=Math.max(1,...review.topFolders.map(f=>f.characters));
      const flist=el(folderBox,'div','aw-week-folders');
      for(const f of review.topFolders.slice(0,6)){
        const frow=el(flist,'div','aw-week-folder');
        const head=el(frow,'div','aw-week-folder-head');
        el(head,'span','aw-week-folder-name',f.folder);
        el(head,'span','aw-week-folder-val',`+${number(f.characters)} 字 · ${f.noteCount} 篇`);
        const fbar=el(frow,'div','aw-progress');
        el(fbar,'i').style.setProperty('--aw-progress',String(f.characters/topChars));
      }
    }
  }
  async copyWeekly(offset=0){
    if(typeof this.plugin.copyWeeklySummary==='function')return this.plugin.copyWeeklySummary(offset,this.contentEl?.ownerDocument);
    const review=Dash.weeklyReview(this.plugin.data,new Date(),offset);
    const md=Dash.formatWeeklyMarkdown(review);
    const clip=this.contentEl.ownerDocument?.defaultView?.navigator?.clipboard??globalThis.navigator?.clipboard;
    if(!clip?.writeText){new Notice('当前环境不支持剪贴板写入。');return false;}
    try{await clip.writeText(md);new Notice(`已复制写作周报（${review.startDate} 至 ${review.endDate}）。`);return true;}
    catch{new Notice('复制周报失败。');return false;}
  }
  async exportCSV(){
    if(this.exportingCsv)return;this.exportingCsv=true;
    const vault=this.app.vault,stamp=Core.dayKey().replace(/-/g,'');
    let path=`${NAME}-${stamp}.csv`;
    for(let i=2;vault.getAbstractFileByPath(path);i++)path=`${NAME}-${stamp}-${i}.csv`;
    try{await vault.create(path,csv(this.plugin.data));new Notice(`已导出到笔记库根目录：${path}`);}
    catch{new Notice('导出失败，请检查笔记库写入权限。');}
    finally{this.exportingCsv=false;}
  }
  async newNote(){
    if(this.creatingNote)return;this.creatingNote=true;
    try{
      if(this.plugin.folderNotes?.getFolder())await this.plugin.folderNotes.createNote();
      else if(typeof this.app.commands?.executeCommandById==='function'){
        if(await this.app.commands.executeCommandById('file-explorer:new-file')===false)new Notice('新建笔记命令暂不可用。');
      }else new Notice('请使用 Obsidian 的新建笔记命令。');
    }catch{new Notice('无法新建笔记，请检查目标文件夹。');}
    finally{this.creatingNote=false;}
  }
  async openFile(path){
    const file=this.app.vault.getAbstractFileByPath(path);
    if(!(file instanceof TFile)){new Notice('这篇笔记已被移动或删除。');return;}
    try{await this.app.workspace.getLeaf('tab').openFile(file);}catch{new Notice('无法打开这篇笔记。');}
  }
}
module.exports={WorkbenchView,VIEW,NAME,viewIcon,overview,modifiedLabel,csv,csvCell,months};

},
"features/folder-notes.js":(module,exports,__awRequire)=>{
'use strict';
const {Component, TFolder, TFile, Notice, Setting} = require('obsidian');

// One child component owns this feature's listeners and transient selection.
class FolderNotes extends Component {
  constructor(plugin) {
    super(); this.plugin=plugin; this.app=plugin.app;
    this.selectedPath=null; this.creating=false; this.stopped=false;
    this.documents=new Map(); this.nativeHooks=[];
  }
  onload() {
    this.attachDocument(this.app.workspace.containerEl?.ownerDocument);
    for(const type of ['file-explorer','markdown']) for(const leaf of this.app.workspace.getLeavesOfType(type))this.attachDocument(leaf.view?.containerEl?.ownerDocument);
    this.hookNativeCommand();
    this.app.workspace.onLayoutReady(()=>{if(!this.stopped)this.hookNativeCommand();});
    this.registerEvent(this.app.workspace.on('window-open',(_leaf,win)=>this.attachDocument(win.document)));
    this.registerEvent(this.app.workspace.on('window-close',(_leaf,win)=>{
      const owner=this.documents.get(win.document);
      if(owner){this.removeChild(owner);this.documents.delete(win.document);}
    }));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{
      if(this.selectedPath===oldPath)this.selectedPath=file.path;
      else if(this.selectedPath?.startsWith(oldPath+'/'))this.selectedPath=file.path+this.selectedPath.slice(oldPath.length);
      this.plugin.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on('delete',file=>{
      if(this.selectedPath===file.path || this.selectedPath?.startsWith(file.path+'/')){
        this.selectedPath=null; this.plugin.scheduleRefresh();
      }
    }));
    this.plugin.addCommand({id:'new-folder-in-selected-folder',name:'在选中文件夹中新建文件夹',checkCallback:checking=>{
      if(!this.getFolder())return false;
      if(!checking)void this.createFolder();
      return true;
    }});
    this.plugin.addCommand({id:'new-note-in-selected-folder',name:'在选中文件夹中新建笔记',checkCallback:checking=>{
      if(!this.getFolder())return false;
      if(!checking)void this.createNote();
      return true;
    }});
  }
  attachDocument(doc) {
    if(!doc || this.documents.has(doc))return;
    const owner=this.addChild(new Component()); this.documents.set(doc,owner);
    owner.registerDomEvent(doc,'click',event=>this.handleClick(event),true);

  }
  getFolder() {
    if(this.stopped || !this.plugin.data.settings.folderNotes || this.selectedPath===null)return null;
    const file=this.app.vault.getAbstractFileByPath(this.selectedPath);
    return file instanceof TFolder ? file : null;
  }
  handleClick(event) {
    if(this.stopped || !this.plugin.data.settings.folderNotes || event.button!==0 || event.defaultPrevented)return;
    const target=event.target?.closest ? event.target : event.target?.parentElement;
    const pane=target?.closest('.workspace-leaf-content[data-type="file-explorer"]');
    if(!pane)return;
    const action=target.closest('.nav-header .nav-action-button');
    if(action && this.getFolder()){
      // Match icons, not translated labels or button positions. Only the file
      // explorer header is eligible; explicit right-click destinations are untouched.
      const kind=action.querySelector?.('.lucide-folder-plus') ? 'folder'
        : action.querySelector?.('.lucide-edit, .lucide-file-plus, .lucide-pen-line, .lucide-square-pen') ? 'note' : null;
      if(kind){
        event.preventDefault(); event.stopImmediatePropagation();
        const originLeaf=this.app.workspace.getLeavesOfType('file-explorer').find(l=>l.view?.containerEl===pane||l.view?.containerEl?.contains?.(pane))||null;
        void this.createItem(kind,originLeaf); return;
      }
    }
    const row=target.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
    if(!row)return;
    const file=this.app.vault.getAbstractFileByPath(row.getAttribute('data-path'));
    const folder=file instanceof TFolder ? file : file instanceof TFile ? file.parent : null;
    if(folder instanceof TFolder){this.selectedPath=folder.path;this.plugin.scheduleRefresh();}
  }
  hookNativeCommand() {
    // Narrow compatibility hooks for native commands with no public destination API.
    for(const [id,kind] of [['file-explorer:new-file','note'],['file-explorer:new-folder','folder']]){
      const command=this.app.commands?.commands?.[id];
      if(typeof command?.callback!=='function' || this.nativeHooks.some(h=>h.command===command))continue;
      const original=command.callback, feature=this;
      const wrapped=function(...args){
        if(feature.getFolder()){
          if(args[0]?.repeat)return;
          return feature.createItem(kind);
        }
        return original.apply(this,args);
      };
      command.callback=wrapped; this.nativeHooks.push({command,original,wrapped});
    }
  }
  createNote(){return this.createItem('note');}
  createFolder(){return this.createItem('folder');}
  async createItem(kind,originLeaf=null) {
    const folder=this.getFolder();
    if(!folder || this.creating)return;
    this.creating=true;
    const isFolder=kind==='folder', label=isFolder?'文件夹':'笔记';
    try {
      let created=null;
      for(let i=0;i<10000;i++) {
        if(this.stopped)return;
        if(this.app.vault.getAbstractFileByPath(folder.path)!==folder){new Notice('目标文件夹已不存在，请重新选择。');return;}
        const base=isFolder?'未命名文件夹':'未命名';
        const name=i===0?base:`${base} ${i}`;
        const path=(folder.path==='/'?'':folder.path+'/')+name+(isFolder?'':'.md');
        if(this.app.vault.getAbstractFileByPath(path))continue;
        try {created=isFolder?await this.app.vault.createFolder(path):await this.app.vault.create(path,'');break;}
        catch(error) {if(!this.app.vault.getAbstractFileByPath(path))throw error;}
      }
      if(!created)throw Error('没有可用的名称');
      if(this.stopped)return;
      if(isFolder){
        const leaves=this.app.workspace.getLeavesOfType('file-explorer');
        const active=this.app.workspace.activeLeaf;
        const explorer=(originLeaf&&leaves.includes(originLeaf)?originLeaf:null)
          ||(active&&leaves.includes(active)?active:null)
          ||leaves[0]||null;
        if(explorer){
          // Same file-explorer state used by the native new-folder action:
          // reveal the new folder and enter inline rename without opening a note.
          await explorer.setViewState({type:'file-explorer',state:{newFile:created.path},active:true});
          if(!this.stopped)await this.app.workspace.revealLeaf(explorer);
        }else if(typeof this.app.workspace.ensureSideLeaf==='function'){
          await this.app.workspace.ensureSideLeaf('file-explorer','left',{active:true,reveal:true,state:{newFile:created.path}});
        }
        this.plugin.scheduleRefresh();
      // As Obsidian's own new note: focused, in the editor, with the title selected for renaming.
      }else await this.app.workspace.getLeaf('tab').openFile(created,{active:true,state:{mode:'source'},eState:{rename:'all'}});
    } catch(error) {new Notice(`新建${label}失败，请检查目标目录或写入权限。`);console.error('Workbench folder creation:',error);}
    finally {this.creating=false;}
  }
  displaySettings(container) {
    new Setting(container).setName('跟随选中文件夹新建')
      .setDesc('左键选择目录后，⌘N 及文件列表顶部的新建笔记、新建文件夹按钮均在其中创建；点击文件时跟随其父目录。未选择目录时保留原行为。')
      .addToggle(toggle=>toggle.setValue(this.plugin.data.settings.folderNotes).onChange(value=>{
        this.plugin.data.settings.folderNotes=value;this.selectedPath=null;this.plugin.changed();
      }));
  }
  onunload(){
    this.stopped=true; this.selectedPath=null; this.documents.clear();
    for(const hook of this.nativeHooks)if(hook.command.callback===hook.wrapped)hook.command.callback=hook.original;
    this.nativeHooks=[];
  }
}
module.exports={FolderNotes};

},
"features/figures.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,Modal,FuzzySuggestModal,Setting,Notice,TFile}=require('obsidian');
const {imagesIn,onlyImages,figureMarkdown,spacedFigure}=__awRequire("features/figure-format.js");
const {findBlock}=__awRequire("features/figure-edit.js");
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

},
"features/figure-format.js":(module,exports,__awRequire)=>{
'use strict';
// The one list of figure layouts. Single images: left / center / right. Multi-image groups:
// grid-N (N columns) and mosaic-left/right (one large image beside a stack of the others).
const GROUP=/^(?:grid-[1-4]|mosaic-(?:left|right))$/;
const LAYOUT=/^(?:left|center|right|grid-[1-4]|mosaic-(?:left|right))$/;
const SIZE_PART=/^\s*(\d+)\s*(?:x\s*(\d+)\s*)?$/i;
// Which family a figure renders as. Matches the stylesheet's [data-callout-metadata^="grid-"]
// prefix test, so a hand-typed grid-5 still behaves as a group and can be switched to a valid one.
const isGroup=meta=>/^(?:grid|mosaic)-/.test(meta);

function splitTrailingPipe(s) {
  const bar=s.lastIndexOf('|');
  if(bar<0)return null;
  // Count consecutive backslashes immediately before "|": odd means table-escaped "\|".
  let slashes=0;
  for(let i=bar-1;i>=0&&s[i]==='\\';i--)slashes++;
  const escaped=slashes%2===1;
  return {prefix:s.slice(0,escaped?bar-1:bar),sep:escaped?'\\|':'|',tail:s.slice(bar+1)};
}
function formatSizePart(match) {
  if(!match)return null;
  const w=Number(match[1]);
  if(!(w>=1))return null;
  if(match[2]!=null){
    const h=Number(match[2]);
    if(!(h>=1))return null;
    return `${w}x${h}`;
  }
  return String(w);
}
function parseWikiInner(inner) {
  if(!inner)return null;
  const split=splitTrailingPipe(inner);
  if(split){
    const sizeMatch=SIZE_PART.exec(split.tail);
    const size=formatSizePart(sizeMatch);
    if(size&&split.prefix){
      return {prefix:split.prefix,sep:split.sep,width:Number(sizeMatch[1]),size};
    }
  }
  return {prefix:inner,sep:'|',width:null,size:null};
}
function parseMdAlt(alt) {
  const bare=SIZE_PART.exec(alt);
  const bareFormatted=formatSizePart(bare);
  if(bareFormatted)return {alt:'',sep:'',bareSize:true,width:Number(bare[1]),size:bareFormatted};
  const split=splitTrailingPipe(alt);
  if(split){
    const sizeMatch=SIZE_PART.exec(split.tail);
    const size=formatSizePart(sizeMatch);
    if(size)return {alt:split.prefix,sep:split.sep,bareSize:false,width:Number(sizeMatch[1]),size};
  }
  return {alt,sep:'|',bareSize:false,width:null,size:null};
}
function findCloseBracket(s, start) {
  let depth=0;
  for(let i=start;i<s.length;i++){
    const c=s[i];
    if(c==='\r'||c==='\n')return -1;
    if(c==='\\'){i++;continue;}
    if(c==='[')depth++;
    else if(c===']'){if(depth===0)return i;depth--;}
  }
  return -1;
}
// Scan Markdown/Wikilink image embeds in order, supporting wikilink aliases (|alt|width)
// and balanced parentheses or angle brackets in Markdown destinations.
function imagesIn(text) {
  const s=String(text||''),found=[];
  let i=0;
  while(i<s.length){
    const at=s.indexOf('![',i);
    if(at<0)break;
    let slashes=0;
    for(let k=at-1;k>=0&&s[k]==='\\';k--)slashes++;
    if(slashes%2===1){i=at+2;continue;}
    if(s[at+2]==='['){
      const end=s.indexOf(']]',at+3);
      if(end>at+3&&!/[\r\n]/.test(s.slice(at+3,end))){
        const parsed=parseWikiInner(s.slice(at+3,end));
        if(parsed){found.push({text:s.slice(at,end+2),index:at,width:parsed.width,size:parsed.size});i=end+2;continue;}
      }
      i=at+2;continue;
    }
    const closeBracket=findCloseBracket(s,at+2);
    if(closeBracket<0||s[closeBracket+1]!=='('){i=at+2;continue;}
    let j=closeBracket+2,closeParen=-1;
    if(s[j]==='<'){
      const closeAngle=s.indexOf('>',j+1);
      if(closeAngle>j+1&&!/[\r\n]/.test(s.slice(j+1,closeAngle))){
        let k=closeAngle+1;
        while(k<s.length&&s[k]!==')'&&s[k]!=='\r'&&s[k]!=='\n')k++;
        if(s[k]===')')closeParen=k;
      }
    }else{
      let depth=1;
      while(j<s.length&&depth>0&&s[j]!=='\r'&&s[j]!=='\n'){
        if(s[j]==='\\'){j+=2;continue;}
        if(s[j]==='(')depth++;
        else if(s[j]===')'){depth--;if(depth===0){closeParen=j;break;}}
        j++;
      }
    }
    if(closeParen>closeBracket+2){
      const {width,size}=parseMdAlt(s.slice(at+2,closeBracket));
      found.push({text:s.slice(at,closeParen+1),index:at,width,size});
      i=closeParen+1;continue;
    }
    i=at+2;
  }
  return found;
}
function imageReference(text) {
  const s=String(text||'').trim();
  const found=imagesIn(s);
  return found.length===1&&found[0].index===0&&found[0].text.length===s.length?s:null;
}
function replaceWidth(embed, width) {
  const rawSize=width==null||width===''?'':String(width).trim();
  if(embed.startsWith('![[')){
    const parsed=parseWikiInner(embed.slice(3,-2));
    if(!parsed)return embed;
    const size=rawSize?parsed.sep+rawSize:'';
    return `![[${parsed.prefix}${size}]]`;
  }
  const closeBracket=findCloseBracket(embed,2);
  if(closeBracket<0)return embed;
  const parsed=parseMdAlt(embed.slice(2,closeBracket));
  if(parsed.bareSize)return `![${rawSize}]${embed.slice(closeBracket+1)}`;
  const size=rawSize?parsed.sep+rawSize:'';
  return `![${parsed.alt}${size}]${embed.slice(closeBracket+1)}`;
}
function onlyImages(text) {
  const s=String(text||''),found=imagesIn(s);
  if(!found.length)return null;
  let pos=0;
  for(const item of found){
    if(s.slice(pos,item.index).trim())return null;
    pos=item.index+item.text.length;
  }
  return s.slice(pos).trim()?null:found;
}
function figureMarkdown(reference, caption='', width='640', align='center') {
  const references=Array.isArray(reference)?reference:[reference];
  const grid=GROUP.test(align);
  if(grid ? references.length<2 : references.length!==1)throw Error(grid?'多图布局至少需要两张图片。':'多张图片请选择多图布局。');
  const images=references.map(imageReference);
  if(images.some(image=>!image))throw Error('请为每个位置选择一张图片。');
  const size=grid?'':String(width??'').trim();
  const sizeMatch=size?SIZE_PART.exec(size):null;
  const sizeW=sizeMatch?Number(sizeMatch[1]):0,sizeH=sizeMatch&&sizeMatch[2]?Number(sizeMatch[2]):null;
  if(size && (!sizeMatch || sizeW<1 || sizeW>4096 || (sizeH!==null && (sizeH<1 || sizeH>4096))))throw Error('宽度请输入 1–4096 的整数，留空使用原图宽度。');
  if(!grid&&!['left','center','right'].includes(align))throw Error('不支持的对齐方式。');
  const title=String(caption??'').replace(/[\r\n]+/g,' ').trim();
  const formattedSize=sizeMatch?formatSizePart(sizeMatch):null;
  const embeds=images.map(image=>replaceWidth(image,formattedSize));
  return `> [!figure|${align}]${title?' '+title:''}\n${embeds.map(embed=>'> '+embed).join('\n')}`;
}
function spacedFigure(before,after,figure) {
  return (before && !before.endsWith('\n\n') ? before.endsWith('\n')?'\n':'\n\n' : '')
    +figure+(after ? after.startsWith('\n\n')?'':after.startsWith('\n')?'\n':'\n\n' : '\n');
}
module.exports={imageReference,imagesIn,onlyImages,replaceWidth,figureMarkdown,spacedFigure,GROUP,LAYOUT,isGroup};

},
"features/figure-edit.js":(module,exports,__awRequire)=>{
'use strict';
// Line-level edits of a figure callout. Every function takes the note's lines and
// returns new lines; nothing here touches the DOM or the vault.
const {LAYOUT,isGroup,imagesIn,replaceWidth}=__awRequire("features/figure-format.js");
const HEADER=/^(\s*(?:(?:[-*+]|\d+[.)])\s+)?>\s*)\[!(figure|table)(?:\|([^\]]*))?\]([+-]?)(.*)$/i;
const ANY_CALLOUT=/^\s*(?:(?:[-*+]|\d+[.)])\s+)?>\s*\[![^\]]+\]/;
const QUOTED=/^\s*>/;

function isEscaped(s,idx){
  let slashes=0;
  for(let k=idx-1;k>=0&&s[k]==='\\';k--)slashes++;
  return slashes%2===1;
}
// Replace inline code spans and Obsidian / HTML comments with equal-length spaces so image
// offsets stay exact while commented or code-quoted embeds are ignored.
function maskVerbatim(line,state){
  let i=0,out='';
  while(i<line.length){
    if(state.obs){
      const end=line.indexOf('%%',i);
      if(end<0){out+=' '.repeat(line.length-i);break;}
      out+=' '.repeat(end+2-i);i=end+2;state.obs=false;continue;
    }
    if(state.html){
      const end=line.indexOf('-->',i);
      if(end<0){out+=' '.repeat(line.length-i);break;}
      out+=' '.repeat(end+3-i);i=end+3;state.html=false;continue;
    }
    if(line[i]==='`'&&!isEscaped(line,i)){
      let n=0;while(i+n<line.length&&line[i+n]==='`')n++;
      let j=i+n,found=-1;
      while(j<line.length){
        if(line[j]!=='`'){j++;continue;}
        let m=0;while(j+m<line.length&&line[j+m]==='`')m++;
        if(m===n){found=j;break;}
        j+=m;
      }
      if(found>=0){out+=' '.repeat(found+n-i);i=found+n;continue;}
      out+=line.slice(i,i+n);i+=n;continue;
    }
    if(line.startsWith('%%',i)&&!isEscaped(line,i)){out+='  ';i+=2;state.obs=true;continue;}
    if(line.startsWith('<!--',i)&&!isEscaped(line,i)){out+='    ';i+=4;state.html=true;continue;}
    out+=line[i++];
  }
  return out;
}

// Strip alternating list markers (- / 1.) and blockquote markers (>) so nested fenced code
// blocks such as "> - ```md" or "- > ```md" open at the right quote depth.
function stripListAndQuotes(body,quotes){
  let s=body,q=quotes;
  while(true){
    const list=/^\s*(?:[-*+]|\d+[.)])\s+/.exec(s);
    if(list){s=s.slice(list[0].length);continue;}
    const bq=/^\s*>\s?/.exec(s);
    if(bq){q++;s=s.slice(bq[0].length);continue;}
    break;
  }
  return {body:s,quotes:q};
}
function matchFenceOpen(body,quotes){
  const stripped=stripListAndQuotes(body,quotes);
  const open=/^\s*(`{3,}|~{3,})(.*)$/.exec(stripped.body);
  if(open&&!(open[1][0]==='`'&&open[2].includes('`')))return {char:open[1][0],len:open[1].length,quotes:stripped.quotes};
  return null;
}

// Compute equal-length masked lines for lines[start+1..end], skipping comments, inline code
// and fenced code blocks (including list-indented fences) so findBlock, setWidth and moveImage
// share one live-image view.
function scanBlockLines(lines, start, end){
  const masked=new Map(),commentState={obs:false,html:false};
  let fence=null;
  const from=Number.isInteger(start)?start+1:0;
  const to=Number.isInteger(end)?Math.min(end,lines.length-1):lines.length-1;
  for(let i=from;i<=to;i++){
    const raw=String(lines[i]||''),clean=raw.replace(/\r$/,'');
    const quotePrefix=/^(?:\s*>)*/.exec(clean)[0],quoteDepth=(quotePrefix.match(/>/g)||[]).length;
    const body=clean.slice(quotePrefix.length);
    if(fence){
      if(quoteDepth<fence.quotes)fence=null;
      else{
        if(new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body))fence=null;
        masked.set(i,' '.repeat(raw.length));
        continue;
      }
    }
    if(!commentState.obs&&!commentState.html){
      const opened=matchFenceOpen(body,quoteDepth);
      if(opened){
        fence=opened;
        masked.set(i,' '.repeat(raw.length));
        continue;
      }
    }
    masked.set(i,maskVerbatim(raw,commentState));
  }
  return masked;
}

// Find the last quoted line belonging to the callout that starts at `start`, ignoring sibling
// callout markers that appear inside fenced code blocks.
function calloutEnd(lines,start){
  let end=start,fence=null;
  while(end+1<lines.length&&QUOTED.test(lines[end+1])){
    const clean=String(lines[end+1]||'').replace(/\r$/,'');
    const quotePrefix=/^(?:\s*>)*/.exec(clean)[0],quoteDepth=(quotePrefix.match(/>/g)||[]).length;
    const body=clean.slice(quotePrefix.length);
    if(fence){
      if(quoteDepth<fence.quotes)fence=null;
      else{
        if(new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body))fence=null;
        end++;continue;
      }
    }
    if(ANY_CALLOUT.test(clean))break;
    const opened=matchFenceOpen(body,quoteDepth);
    if(opened)fence=opened;
    end++;
  }
  return end;
}

// Walk up to the callout header and down to its last quoted line.
function findBlock(lines, line) {
  if(line<0||line>=lines.length||(!QUOTED.test(lines[line])&&!HEADER.test(lines[line])))return null;
  let top=line;
  while(top>0&&(QUOTED.test(lines[top-1])||ANY_CALLOUT.test(lines[top-1])))top--;
  let start=-1,end=-1;
  for(let cur=top;cur<=line;){
    if(ANY_CALLOUT.test(lines[cur])){
      const curEnd=calloutEnd(lines,cur);
      if(line<=curEnd){start=cur;end=curEnd;break;}
      cur=curEnd+1;
    }else cur++;
  }
  if(start<0)return null;
  const header=HEADER.exec(lines[start]);
  if(!header||header[2].toLowerCase()!=='figure')return null;
  // Every live image, in render order, skipping inline code, comments and fenced code blocks.
  const images=[],masked=scanBlockLines(lines,start,end);
  for(let i=start+1;i<=end;i++)imagesIn(masked.get(i)).forEach((found,at)=>images.push({line:i,at,width:found.width}));
  return {start,end,prefix:header[1],meta:(header[3]||'').trim(),fold:header[4],caption:header[5],images};
}
function findBlocksInRange(lines, startLine, endLine) {
  const from=Math.max(0,startLine|0),to=Math.min(lines.length-1,endLine|0),blocks=[];
  let fence=null;
  const commentState={obs:false,html:false};
  for(let i=from;i<=to;i++){
    const clean=String(lines[i]||'').replace(/\r$/,'');
    const quotePrefix=/^(?:\s*>)*/.exec(clean)[0],quoteDepth=(quotePrefix.match(/>/g)||[]).length;
    const body=clean.slice(quotePrefix.length);
    if(fence){
      if(quoteDepth<fence.quotes)fence=null;
      else if(new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body)){fence=null;continue;}
      else continue;
    }
    const wasInComment=commentState.obs||commentState.html;
    if(!wasInComment){
      const opened=matchFenceOpen(body,quoteDepth);
      if(opened){fence=opened;continue;}
    }
    const masked=maskVerbatim(clean,commentState);
    if(wasInComment)continue;
    const header=HEADER.exec(masked);
    if(!header||header[2].toLowerCase()!=='figure')continue;
    const block=findBlock(lines,i);
    if(block){blocks.push(block);i=block.end;}
  }
  return blocks;
}
function setWidth(lines, block, imageIndex, width) {
  const image=block.images[imageIndex];
  if(!image)throw Error('找不到这张图片。');
  if(width!==null&&(!Number.isInteger(width)||width<1||width>4096))throw Error('宽度需为 1–4096 的整数。');
  const masked=scanBlockLines(lines,block.start,block.end);
  const next=lines.slice();
  next[image.line]=replaceImage(lines[image.line],image.at,found=>replaceWidth(found.text,width),masked.get(image.line));
  return next;
}
// The line with its at-th live image rewritten (using masked text when comments/code are present).
function replaceImage(text,at,rewrite,maskedText=text){
  const found=imagesIn(maskedText)[at];
  if(!found)throw Error('找不到这张图片。');
  const raw=text.slice(found.index,found.index+found.text.length);
  return text.slice(0,found.index)+rewrite({...found,text:raw})+text.slice(found.index+found.text.length);
}
function setMeta(lines, block, meta) {
  if(!LAYOUT.test(meta))throw Error('不支持的布局。');
  const grid=isGroup(meta),wasGrid=isGroup(block.meta);
  if(grid!==wasGrid)throw Error(grid?'单图不能切换为多图布局。':'多图组只能切换多图布局。');
  const next=lines.slice();
  next[block.start]=`${block.prefix}[!figure|${meta}]${block.fold}${block.caption}`;
  return next;
}
// Reorder images by swapping only the image embed substrings so captions, blank quoted lines,
// prefixes, and surrounding single- or multi-line comments always stay intact in place.
function moveImage(lines, block, from, to) {
  const images=block.images;
  const valid=i=>Number.isInteger(i)&&i>=0&&i<images.length;
  if(!valid(from)||!valid(to))throw Error('找不到要移动的图片。');
  const masked=scanBlockLines(lines,block.start,block.end);
  const readText=image=>{
    const m=masked.get(image.line)??lines[image.line];
    const found=imagesIn(m)[image.at];
    if(!found)throw Error('找不到这张图片。');
    return lines[image.line].slice(found.index,found.index+found.text.length);
  };
  const order=images.map(readText);
  const [moved]=order.splice(from,1);order.splice(to,0,moved);
  const next=lines.slice();
  // From the last image back, so the positions of earlier images on a line stay valid.
  for(let i=images.length-1;i>=0;i--){
    const {line,at}=images[i];
    next[line]=replaceImage(next[line],at,()=>order[i],masked.get(line));
  }
  return next;
}
// "图 1"、"表 2-3"、"Figure 4"、"Fig. 5"、"Table 6": the label part of a caption.
const LABEL=/^\s*((?:图|表|Fig\.?|Figure|Table)\s*\d+(?:[.\-–]\d+)*)/i;
function captionLabel(text) {
  const m=LABEL.exec(text);
  return m?{label:m[1],rest:text.slice(m[0].length)}:null;
}
module.exports={findBlock,findBlocksInRange,setWidth,setMeta,moveImage,captionLabel,imagesIn,replaceWidth,isGroup};

},
"features/screenshot-names.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,TFile,Setting,Notice}=require('obsidian');
function screenshotStem(noteName,date=new Date()) {
  const cleaned=String(noteName).normalize('NFC').replace(/[<>:"/\\|?*\[\]#^\x00-\x1f]/g,'-').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');
  // 32 code points keeps the UTF-8 filename comfortably below filesystem limits.
  const title=Array.from(cleaned||'笔记').slice(0,32).join('');
  const pad=(n,size=2)=>String(n).padStart(size,'0');
  return `${title}-截图-${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${pad(date.getMilliseconds(),3)}`;
}
function isDefaultScreenshot(name,extension) {
  return /^Pasted image(?:[\s_-]*\d[\d\s_.-]*)?$/i.test(name) && /^(png|jpe?g|webp)$/i.test(extension);
}
class ScreenshotNames extends Component {
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;this.stopped=false;this.lastStem='';this.sequence=0;}
  onload(){
    const vault=this.app.vault, original=vault.getAvailablePathForAttachments;
    // Native paste calls this resolver directly, before writing the image/link.
    // Only the default screenshot basename is replaced; the native destination,
    // collision resolution, clipboard handling and editor insertion stay intact.
    if(typeof original!=='function')return;
    const feature=this;
    this.original=original;
    this.wrapped=function(name,extension,source,...rest){
      let stem=name;
      const note=source || feature.app.workspace.getActiveFile();
      if(!feature.stopped && feature.plugin.data.settings.nameScreenshots && note instanceof TFile && note.extension==='md' && isDefaultScreenshot(name,extension)){
        stem=screenshotStem(note.basename);
        if(stem===feature.lastStem)feature.sequence++;else {feature.lastStem=stem;feature.sequence=0;}
        if(feature.sequence)stem+=`-${feature.sequence}`;
      }
      return original.call(this,stem,extension,source,...rest);
    };
    vault.getAvailablePathForAttachments=this.wrapped;
  }
  displaySettings(container){
    new Setting(container).setName('截图按笔记命名').setDesc('新粘贴的默认截图命名为“笔记名-截图-日期-时间”；保存目录沿用附件设置。已有图片和自定义名称不变。')
      .addToggle(t=>t.setValue(this.plugin.data.settings.nameScreenshots).onChange(value=>{
        this.plugin.data.settings.nameScreenshots=value;this.plugin.changed();
        if(value&&!this.wrapped)new Notice('当前 Obsidian 版本的截图命名接口不兼容，暂保留默认名称。');
      }));
  }
  onunload(){
    this.stopped=true;
    if(this.wrapped && this.app.vault.getAvailablePathForAttachments===this.wrapped)this.app.vault.getAvailablePathForAttachments=this.original;
    this.original=null;this.wrapped=null;this.lastStem='';
  }
}
module.exports={ScreenshotNames,screenshotStem,isDefaultScreenshot};

},
"features/figure-tools.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,Notice,Setting,TFile,setIcon}=require('obsidian');
const Edit=__awRequire("features/figure-edit.js");
const FIGURE='.callout[data-callout="figure"]';
const CAPTIONED='.callout:is([data-callout="figure"],[data-callout="table"]) .callout-title-inner';
const ALIGN=[['left','align-left','左对齐'],['center','align-center','居中'],['right','align-right','右对齐']];
const MOSAIC=[['mosaic-left','layout-panel-left','大图在左'],['mosaic-right','layout-panel-left','大图在右']];
const MIN_WIDTH=40;
// Resizing snaps to these fractions of the column when the edge comes within SNAP px.
const SNAP_FRACTIONS=[1/4,1/3,1/2,2/3,3/4,1],SNAP=10;
// A drag only targets a slot while the pointer stays this close to the figure.
const REACH=96;
// Edits that name an image by its number need the rendered images and the source to agree.
const numbered=(figure,change)=>(lines,block)=>{
  if(block.images.length!==figure.querySelectorAll('.image-embed').length)throw Error('图片与源码对不上（例如含网络图片），请在源码中修改这组插图。');
  return change(lines,block);
};
const rectIn=(rect,origin)=>({left:rect.left-origin.left,top:rect.top-origin.top,width:rect.width,height:rect.height});
const centre=r=>({x:r.left+r.width/2,y:r.top+r.height/2});
// Nearest slot to a point, or -1 when the point is farther than REACH from every slot edge.
function nearestSlot(slots,x,y){
  let best=-1,bestDistance=Infinity;
  slots.forEach((r,i)=>{
    const dx=Math.max(r.left-x,0,x-(r.left+r.width)),dy=Math.max(r.top-y,0,y-(r.top+r.height));
    const c=centre(r),edge=Math.hypot(dx,dy),distance=edge*1000+Math.hypot(c.x-x,c.y-y);
    if(edge<=REACH&&distance<bestDistance){best=i;bestDistance=distance;}
  });
  return best;
}
// Snap a width to the nearest column fraction within SNAP px; returns {width, fraction|null}.
// In a narrow column neighbouring fractions overlap, so the closest one wins.
function snapWidth(width,column){
  let best=null,bestDistance=Infinity;
  for(const f of SNAP_FRACTIONS){const d=Math.abs(width-column*f);if(d<=SNAP&&d<bestDistance){best=f;bestDistance=d;}}
  return best===null?{width,fraction:null}:{width:Math.round(column*best),fraction:best};
}
// A pointer position in the figure's own coordinates (stable while the page scrolls).
const pointerIn=(figure,event)=>{const r=figure.getBoundingClientRect();return {x:event.clientX-r.left,y:event.clientY-r.top};};
const percent=f=>f===1?'整列':`${Math.round(f*100)}%`;

// Bold the "图 1" / "表 2" label of a caption; the rest stays a plain text node.
function markLabel(title) {
  if(title.querySelector('.aw-caption-label'))return;
  const first=title.firstChild;
  if(!first||first.nodeType!==3)return;
  const found=Edit.captionLabel(first.textContent);
  if(!found)return;
  const label=title.ownerDocument.createElement('span');
  label.className='aw-caption-label';label.textContent=found.label;
  first.textContent=found.rest;title.insertBefore(label,first);
}
// Mark inline <code> inside diagram list items that is followed by text/inline nodes,
// so only true trailing tags become pill badges while mid-sentence code stays inline.
function markDiagramInlineCode(el){
  if(!el||typeof el.querySelectorAll!=='function')return;
  const diagrams=[...el.querySelectorAll('.callout[data-callout="diagram"]')];
  if(el.matches?.('.callout[data-callout="diagram"]'))diagrams.push(el);
  for(const diagram of diagrams){
    if(typeof diagram?.querySelectorAll!=='function')continue;
    for(const code of diagram.querySelectorAll('li > code, li > p > code')){
      let trailing=true;
      for(let n=code.nextSibling;n;n=n.nextSibling){
        if(n.nodeType===3&&!String(n.textContent||'').trim())continue;
        if(n.nodeType===1&&(n.tagName==='UL'||n.tagName==='OL'))break;
        trailing=false;break;
      }
      code.classList?.toggle?.('aw-diagram-inline-code',!trailing);
    }
  }
}
// Hide Obsidian's auto-generated "Figure" placeholder when a figure callout has no caption.
function syncCaption(figure) {
  const title=figure.querySelector?.(':scope > .callout-title .callout-title-inner');
  if(!title)return;
  const text=String(title.textContent||'').trim();
  const untitled=!text||text==='Figure';
  figure.classList?.toggle('aw-figure-untitled',untitled);
  if(!untitled)markLabel(title);
}
function syncPressed(figure) {
  const meta=figure.dataset?.calloutMetadata||'center';
  figure.querySelectorAll?.(':scope > .aw-figure-bar .aw-figure-option')?.forEach(b=>{
    b.setAttribute('aria-pressed',String(b.dataset.awMeta===meta));
  });
}

// Hover tools for figure callouts: a layout bar, a resize handle on every image (snapping
// to column fractions with an outline), and a move grip. Dragging a grid image outlines the
// slot it would land in; dragging a single image outlines the left / centre / right
// positions. Every change is written back to the note's Markdown, so print follows.
class FigureTools extends Component {
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;this.documents=new Map();this.decorated=new WeakSet();this.contexts=new WeakMap();this.gesture=null;this.lastResizeTap=null;this.stopped=false;}
  onload(){
    this.attachDocument(this.app.workspace.containerEl?.ownerDocument);
    const attachAll=()=>{if(!this.stopped)this.app.workspace.iterateAllLeaves?.(leaf=>this.attachDocument(leaf?.view?.containerEl?.ownerDocument));};
    attachAll();
    this.app.workspace.onLayoutReady?.(attachAll);
    this.registerEvent(this.app.workspace.on('window-open',(_leaf,win)=>this.attachDocument(win.document)));
    this.registerEvent(this.app.workspace.on('window-close',(_leaf,win)=>{
      const owner=this.documents.get(win.document);
      if(owner){this.removeChild(owner);this.documents.delete(win.document);}
    }));
    this.plugin.registerMarkdownPostProcessor((el,ctx)=>this.process(el,ctx));
  }
  onunload(){
    this.stopped=true;
    this.endGesture();
    for(const doc of this.documents.keys()){
      doc.querySelectorAll?.('.aw-figure-bar,.aw-figure-grip,.aw-figure-resize,.aw-figure-outline,.aw-figure-ghost')?.forEach(el=>el.remove());
      doc.querySelectorAll?.('.aw-figure-editable')?.forEach(el=>el.classList.remove('aw-figure-editable','aw-figure-resizing','aw-figure-moving'));
    }
    this.documents.clear();
    this.decorated=new WeakSet();
  }
  enabled(){return this.plugin.data.settings.figureTools!==false;}
  attachDocument(doc){
    if(!doc||this.documents.has(doc))return;
    const owner=this.addChild(new Component());this.documents.set(doc,owner);
    owner.registerDomEvent(doc,'mouseover',event=>this.hover(event));
    owner.registerDomEvent(doc,'pointerdown',event=>this.pointerDown(event),true);
    owner.registerDomEvent(doc,'click',event=>this.onClick(event));
  }
  // Reading view (and rendered callouts in Live Preview): label captions, hide default "Figure"
  // placeholder on untitled figures, and keep each figure's context for reading-view edits.
  process(el,ctx){
    const titles=[...el.querySelectorAll(CAPTIONED)];
    if(el.matches?.(CAPTIONED))titles.push(el);
    titles.forEach(markLabel);
    const figures=[...el.querySelectorAll(FIGURE)];
    if(el.matches?.(FIGURE))figures.push(el);
    for(const figure of figures){
      syncCaption(figure);
      if(ctx?.getSectionInfo?.(el))this.contexts.set(figure,{ctx,el});
    }
    markDiagramInlineCode(el);
  }
  // The Markdown view a figure belongs to; null for figures in embedded notes, hover previews
  // and other views, which are not edited in place.
  viewOf(figure){
    if(figure.closest('.markdown-embed,.hover-popover'))return null;
    return this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view).find(v=>v?.containerEl?.contains(figure))??null;
  }
  hover(event){
    if(!this.enabled()||this.gesture)return;
    const figure=event.target?.closest?.(FIGURE);
    if(!figure||figure.classList?.contains?.('is-collapsed')||!figure.closest('.markdown-preview-view,.markdown-source-view')||figure.parentElement?.closest?.('.callout,blockquote')||!this.viewOf(figure))return;
    if(this.decorated.has(figure)&&figure.querySelector(':scope > .aw-figure-bar')){
      syncCaption(figure);syncPressed(figure);return;
    }
    this.decorate(figure);
  }
  decorate(figure){
    this.decorated.add(figure);
    const doc=figure.ownerDocument,meta=figure.dataset.calloutMetadata||'center',group=Edit.isGroup(meta);
    syncCaption(figure);
    figure.classList.add('aw-figure-editable');
    const bar=doc.createElement('div');bar.className='aw-figure-bar';bar.contentEditable='false';
    const add=(value,label,iconName,text,cls='')=>{
      const b=doc.createElement('button');b.type='button';b.className='aw-figure-option'+cls;
      b.dataset.awMeta=value;b.title=label;b.setAttribute('aria-label',label);
      b.setAttribute('aria-pressed',String(value===meta));
      if(iconName)setIcon(b,iconName);else b.textContent=text;
      bar.appendChild(b);
    };
    if(group){
      const caption=doc.createElement('span');caption.className='aw-figure-bar-label';caption.textContent='列';bar.appendChild(caption);
      for(let n=1;n<=4;n++)add(`grid-${n}`,`${n} 列`,null,String(n));
      const rule=doc.createElement('span');rule.className='aw-figure-bar-rule';bar.appendChild(rule);
      for(const [value,iconName,label] of MOSAIC)add(value,label,iconName,null,value==='mosaic-right'?' aw-flip':'');
    }else for(const [value,iconName,label] of ALIGN)add(value,label,iconName);
    figure.appendChild(bar);
    figure.querySelectorAll('.image-embed').forEach((embed,index)=>{
      const grip=doc.createElement('span');grip.contentEditable='false';grip.dataset.awIndex=String(index);grip.className='aw-figure-grip';
      grip.title=group?'拖动到另一个位置':'拖到左、中、右对齐位置';setIcon(grip,group?'grip-vertical':'move');
      const handle=doc.createElement('span');handle.contentEditable='false';handle.dataset.awIndex=String(index);
      handle.className='aw-figure-resize';handle.title='拖动调整宽度，双击恢复默认';
      embed.append(grip,handle);
    });
  }
  onClick(event){
    // Keyboard Enter/Space and programmatic clicks have detail === 0; mouse clicks are handled on pointerdown.
    if(!this.enabled()||event.detail!==0)return;
    const target=event.target?.closest?.('.aw-figure-option');
    const figure=target?.closest(FIGURE);
    if(!figure)return;
    event.preventDefault();event.stopPropagation();
    const meta=target.dataset.awMeta;
    if(target.getAttribute('aria-pressed')!=='true')void this.edit(figure,(lines,block)=>Edit.setMeta(lines,block,meta));
  }
  pointerDown(event){
    if(!this.enabled()||event.button!==0)return;
    const target=event.target?.closest?.('.aw-figure-option,.aw-figure-resize,.aw-figure-grip');
    const figure=target?.closest(FIGURE);
    if(!figure)return;
    // Keep CodeMirror from moving the cursor into the callout source.
    event.preventDefault();event.stopPropagation();
    // Settle any gesture still open before the next one marks up the DOM.
    this.endGesture(true);
    if(target.classList.contains('aw-figure-option')){
      const meta=target.dataset.awMeta;
      if(target.getAttribute('aria-pressed')!=='true')void this.edit(figure,(lines,block)=>Edit.setMeta(lines,block,meta));
      return;
    }
    const index=Number(target.dataset.awIndex),embed=target.closest('.image-embed');
    if(target.classList.contains('aw-figure-resize')){
      const now=Date.now(),prev=this.lastResizeTap;
      if(prev&&prev.target===target&&now-prev.at<400){
        this.lastResizeTap=null;
        void this.edit(figure,numbered(figure,(lines,block)=>Edit.setWidth(lines,block,index,null)));
        return;
      }
      this.lastResizeTap={target,at:now};
      this.startResize(event,figure,embed,index);
    }
    else if(Edit.isGroup(figure.dataset.calloutMetadata||''))this.startReorder(event,figure,embed,index);
    else this.startAlign(event,figure,embed);
  }
  // An outline drawn over the figure (absolute, in figure coordinates) during a gesture.
  outline(figure,cls,label){
    const box=figure.ownerDocument.createElement('div');box.className='aw-figure-outline '+cls;box.contentEditable='false';
    if(label){const tag=figure.ownerDocument.createElement('span');tag.className='aw-figure-outline-label';tag.textContent=label;box.appendChild(tag);}
    figure.appendChild(box);this.gesture?.overlays.push(box);return box;
  }
  place(box,rect){
    if(!rect){box.hidden=true;return;}
    box.hidden=false;
    for(const k of ['left','top','width','height'])box.style[k]=Math.round(rect[k])+'px';
  }
  startResize(event,figure,embed,index){
    const img=embed?.querySelector('img');
    if(!img)return;
    const meta=figure.dataset.calloutMetadata||'center',group=Edit.isGroup(meta);
    // Track the dragged edge 1:1: left-aligned grows right (+1x), right-aligned drags bottom-left (-1x),
    // and centred single or grid/mosaic cells grow symmetrically from centre (+2x).
    const scale=!group&&meta==='left'?1:!group&&meta==='right'?-1:2;
    const start=img.getBoundingClientRect(),x=event.clientX;
    const ratio=img.naturalWidth>0&&img.naturalHeight>0?img.naturalHeight/img.naturalWidth:start.height/Math.max(1,start.width);
    // Single images snap to fractions of the text column; grid images are capped by their cell.
    const column=group?null:(figure.querySelector(':scope > .callout-content')?.getBoundingClientRect().width||null);
    let width=start.width,fraction=null,moved=false;
    // While dragging, the embed box follows the image so the dot stays on the image's corner,
    // and screen caps (max-width / max-height / object-fit) are lifted only once the pointer
    // actually moves so a plain click never causes an unsized image to jump in size.
    const preview=()=>{img.style.width='';img.style.maxWidth='';img.style.maxHeight='';img.style.objectFit='';embed.style.width='';embed.style.maxWidth='';};
    figure.classList.add('aw-figure-resizing');embed.style.width='fit-content';
    this.beginGesture(figure.ownerDocument,{
      target:event.target,pointerId:event.pointerId,
      cleanup:()=>{figure.classList.remove('aw-figure-resizing');delete embed.dataset.awWidth;},
      revert:preview,
    });
    const guide=column?this.outline(figure,'aw-figure-guide',''):null;
    if(guide)guide.hidden=true;
    this.gesture.onMove=move=>{
      if(!moved&&Math.abs(move.clientX-x)<3)return;
      if(!moved){
        moved=true;this.lastResizeTap=null;
        if(column){img.style.maxWidth='100%';embed.style.maxWidth='100%';}
        img.style.maxHeight='none';img.style.objectFit='initial';
      }
      const raw=Math.max(MIN_WIDTH,start.width+(move.clientX-x)*scale),snapped=column?snapWidth(raw,column):{width:raw,fraction:null};
      width=Math.min(snapped.width,column||Infinity);fraction=snapped.fraction;
      img.style.width=Math.round(width)+'px';
      const shown=Math.round(img.getBoundingClientRect().width||width);
      embed.dataset.awWidth=fraction?`${shown}px · ${percent(fraction)}`:`${Math.round(shown/10)*10}px`;
      if(guide){
        if(fraction){
          const at=rectIn(img.getBoundingClientRect(),figure.getBoundingClientRect());
          this.place(guide,{left:at.left,top:at.top,width:shown,height:shown*ratio});
        }else guide.hidden=true;
      }
    };
    // The preview stays until the note re-renders with the new width; if nothing is written
    // (no real change, or the write fails) the image goes back to how it was.
    this.gesture.onEnd=async()=>{
      if(!moved){preview();return;}
      const shown=img.getBoundingClientRect().width||width;
      if(Math.abs(shown-start.width)<3){preview();return;}
      const final=Math.min(4096,Math.max(MIN_WIDTH,fraction?Math.round(shown):Math.round(shown/10)*10));
      if(!await this.edit(figure,numbered(figure,(lines,block)=>Edit.setWidth(lines,block,index,final))))preview();
    };
  }
  // Grid / mosaic: a small copy of the image follows the pointer; the nearest slot is outlined.
  startReorder(event,figure,embed,from){
    const embeds=[...figure.querySelectorAll('.image-embed')],origin=figure.getBoundingClientRect();
    // Slots are kept in figure coordinates, so scrolling during the drag doesn't shift them.
    const slots=embeds.map(e=>rectIn(e.getBoundingClientRect(),origin));
    let to=from;
    this.beginGesture(figure.ownerDocument,{target:event.target,pointerId:event.pointerId,cleanup:this.lift(figure,embed)});
    const slot=this.outline(figure,'aw-figure-slot','放到这里');slot.hidden=true;
    const ghost=this.ghost(embed,event);
    this.gesture.onMove=move=>{
      this.moveGhost(ghost,move);
      const at=pointerIn(figure,move);
      to=nearestSlot(slots,at.x,at.y);
      this.place(slot,to<0||to===from?null:slots[to]);
    };
    this.gesture.onEnd=()=>{if(to>=0&&to!==from)void this.edit(figure,numbered(figure,(lines,block)=>Edit.moveImage(lines,block,from,to)));};
  }
  // Single image: three outlines (left / centre / right) of the image's size; drop on one to align.
  startAlign(event,figure,embed){
    const img=embed?.querySelector('img'),content=figure.querySelector(':scope > .callout-content');
    if(!img||!content)return;
    const doc=figure.ownerDocument,origin=figure.getBoundingClientRect(),box=rectIn(img.getBoundingClientRect(),origin),area=rectIn(content.getBoundingClientRect(),origin);
    const current=figure.dataset.calloutMetadata||'center';
    // A full-width image has nowhere to move: say so instead of offering identical targets.
    if(area.width-box.width<24){
      this.beginGesture(doc,{target:event.target,pointerId:event.pointerId});
      this.place(this.outline(figure,'aw-figure-slot','图片已占满整列，先拖动右下角缩小'),box);
      return;
    }
    const positions=[['left',area.left],['center',area.left+(area.width-box.width)/2],['right',area.left+area.width-box.width]];
    const slots=positions.map(([,left])=>({left,top:box.top,width:box.width,height:box.height}));
    this.beginGesture(doc,{target:event.target,pointerId:event.pointerId,cleanup:this.lift(figure,embed)});
    const outlines=positions.map(([meta],i)=>{
      const o=this.outline(figure,'aw-figure-slot aw-figure-slot-quiet',{left:'左对齐',center:'居中',right:'右对齐'}[meta]);o.dataset.awSlot=meta;
      this.place(o,slots[i]);if(meta===current)o.hidden=true;return o;
    });
    const ghost=this.ghost(embed,event);
    let target=-1;
    this.gesture.onMove=move=>{
      this.moveGhost(ghost,move);
      const at=pointerIn(figure,move);
      target=nearestSlot(slots,at.x,at.y);
      outlines.forEach((o,i)=>o.classList.toggle('is-target',i===target));
    };
    this.gesture.onEnd=()=>{
      const meta=positions[target]?.[0];
      if(meta&&meta!==current)void this.edit(figure,(lines,block)=>Edit.setMeta(lines,block,meta));
    };
  }
  // Mark the image as picked up; returns the undo for the gesture's cleanup.
  lift(figure,embed){
    embed.classList.add('aw-figure-dragging');figure.classList.add('aw-figure-moving');
    return ()=>{embed.classList.remove('aw-figure-dragging');figure.classList.remove('aw-figure-moving');};
  }
  ghost(embed,event){
    const img=embed.querySelector('img'),doc=embed.ownerDocument;
    if(!img)return null;
    const ghost=doc.createElement('img');ghost.className='aw-figure-ghost';ghost.src=img.currentSrc||img.src;ghost.alt='';
    doc.body.appendChild(ghost);this.gesture?.overlays.push(ghost);this.moveGhost(ghost,event);return ghost;
  }
  moveGhost(ghost,event){if(ghost){ghost.style.left=event.clientX+'px';ghost.style.top=event.clientY+'px';}}
  // One gesture at a time. However it ends, overlays are removed and cleanup() runs;
  // revert() also undoes live previews when the gesture is abandoned instead of completed:
  // Escape, a cancelled pointer (system gesture, touch scroll, pen out of range) or unload.
  beginGesture(doc,{cleanup=null,revert=null,target=null,pointerId=null}={}){
    this.endGesture(true);
    const win=doc.defaultView||null;
    const gesture={doc,win,target,pointerId,overlays:[],cleanup,revert,onMove:null,onEnd:null};
    gesture.move=event=>gesture.onMove?.(event);
    gesture.up=()=>{const done=gesture.onEnd;this.endGesture(false);void done?.();};
    gesture.abort=()=>this.endGesture(true);
    // Escape is consumed here so the editor doesn't also act on it (Vim mode, popovers).
    gesture.key=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.endGesture(true);}};
    if(pointerId!=null)try{target?.setPointerCapture?.(pointerId);}catch{}
    doc.addEventListener('pointermove',gesture.move);doc.addEventListener('pointerup',gesture.up);
    doc.addEventListener('pointercancel',gesture.abort);doc.addEventListener('keydown',gesture.key,true);
    win?.addEventListener?.('blur',gesture.abort);
    this.gesture=gesture;
  }
  endGesture(cancelled=true){
    const g=this.gesture;
    if(!g)return;
    this.gesture=null;
    if(g.pointerId!=null)try{g.target?.releasePointerCapture?.(g.pointerId);}catch{}
    g.doc.removeEventListener('pointermove',g.move);g.doc.removeEventListener('pointerup',g.up);
    g.doc.removeEventListener('pointercancel',g.abort);g.doc.removeEventListener('keydown',g.key,true);
    g.win?.removeEventListener?.('blur',g.abort);
    for(const node of g.overlays)node.remove();
    g.cleanup?.();
    if(cancelled)g.revert?.();
  }
  // Live Preview edits go through the editor (undoable); reading view edits rewrite the file
  // after checking the block is still what the view shows. apply() resolves to whether the
  // note changed.
  locate(figure){
    const view=this.viewOf(figure);
    if(!view)return null;
    if(figure.closest('.markdown-source-view')){
      const editor=view.editor,cm=editor?.cm;
      if(!editor||typeof cm?.posAtDOM!=='function'||typeof cm.dispatch!=='function')return null;
      const line=cm.state.doc.lineAt(cm.posAtDOM(figure)).number-1;
      return {apply:change=>{
        const lines=editor.getValue().split('\n'),block=Edit.findBlock(lines,line);
        if(!block)throw Error('这里不是插图块。');
        const doc=cm.state.doc,insert=change(lines,block).slice(block.start,block.end+1).join('\n');
        if(insert===lines.slice(block.start,block.end+1).join('\n'))return false;
        // Straight to CodeMirror, still one undoable step. Editor.replaceRange would also scroll
        // the cursor into view, and the cursor is wherever it was before the click (the toolbar
        // keeps it out of the callout), often the top of the note: the page would jump there.
        // Not an "input." event: a layout change is not writing, and is never merged into the
        // typing before it in the undo history.
        cm.dispatch({changes:{from:doc.line(block.start+1).from,to:doc.line(block.end+1).to,insert},userEvent:'set.figure'});
        return true;
      }};
    }
    // Reading view: where the figure's section is now (Obsidian moves unchanged sections without
    // running post-processors again), in the file the view shows now (it may have been renamed).
    const entry=this.contexts.get(figure),ctx=entry?.ctx??entry,sectionEl=entry?.el??null;
    const info=ctx?.getSectionInfo?.(figure)||ctx?.getSectionInfo?.(sectionEl),file=view.file;
    if(!info||!(file instanceof TFile))return null;
    const line=info.lineStart,lineEnd=Number.isInteger(info.lineEnd)?info.lineEnd:line;
    const shown=String(info.text??'').split(/\r?\n/);
    const editableFig=f=>!f.parentElement?.closest?.('.callout,blockquote')&&!f.closest?.('.markdown-embed,.hover-popover');
    const sectionFigs=sectionEl?(sectionEl.matches?.(FIGURE)?[sectionEl]:[...sectionEl.querySelectorAll(FIGURE)]).filter(editableFig):[];
    const figOrdinal=sectionFigs.length?sectionFigs.indexOf(figure):0;
    if(figOrdinal<0)return null;
    return {apply:async change=>{
      let changed=false;
      await this.app.vault.process(file,data=>{
        const lines=[],eols=[];
        let start=0;
        for(const m of data.matchAll(/\r\n|\n/g)){
          lines.push(data.slice(start,m.index));eols.push(m[0]);start=m.index+m[0].length;
        }
        lines.push(data.slice(start));
        const defaultEol=eols.includes('\r\n')?'\r\n':'\n';
        const inSection=lineEnd>line?Edit.findBlocksInRange(lines,line,lineEnd):[];
        let block=null;
        if(inSection.length){
          block=sectionFigs.length&&inSection.length!==sectionFigs.length?null:(inSection[figOrdinal]??null);
        }else{
          const direct=Edit.findBlock(lines,line);
          block=direct&&direct.start===line?direct:null;
        }
        const same=block&&block.start>=line&&(lineEnd<=line||block.end<=lineEnd)&&lines.slice(block.start,block.end+1).join('\n')===shown.slice(block.start,block.end+1).join('\n');
        if(!same)throw Error('笔记内容已变化，请稍后重试。');
        const next=change(lines,block);
        changed=next.length!==lines.length||next.some((l,i)=>l!==lines[i]);
        if(!changed)return data;
        const delta=next.length-lines.length;
        const updated=next.slice(block.start,block.end+1+delta);
        const oldCount=block.end-block.start+1;
        const newEols=updated.length>1?Array(updated.length-1).fill(defaultEol):[];
        lines.splice(block.start,oldCount,...updated);
        eols.splice(block.start,Math.max(0,oldCount-1),...newEols);
        if(eols.length>Math.max(0,lines.length-1))eols.length=Math.max(0,lines.length-1);
        let out='';
        for(let i=0;i<lines.length;i++){out+=lines[i];if(i<lines.length-1)out+=eols[i]??defaultEol;}
        return out;
      });
      return changed;
    }};
  }
  // Resolves true once the change is written; false when there was nothing to change, or after
  // showing why it wasn't written.
  async edit(figure,change){
    try{
      const located=this.locate(figure);
      if(!located){new Notice('无法定位这张插图的源码，请在编辑或阅读视图中重试。');return false;}
      return await located.apply(change)!==false;
    }catch(error){new Notice(error?.message||'修改插图失败。');return false;}
  }
  displaySettings(container){
    new Setting(container).setName('插图编辑工具').setDesc('悬停插图时显示布局工具条；拖动角落圆点调整宽度（单图靠近 1/4、1/3、1/2、2/3、3/4、整列时吸附，双击恢复默认）；拖动底角手柄：多图组移动图片位置，单图移到左、中、右对齐。拖动时会显示目标位置的轮廓，按 Esc 取消。修改直接写回 Markdown。')
      .addToggle(t=>t.setValue(this.enabled()).onChange(v=>{this.plugin.data.settings.figureTools=v;this.plugin.applyAppearanceEverywhere();this.plugin.changed();}));
  }
}
module.exports={FigureTools,markLabel,markDiagramInlineCode,syncCaption,syncPressed,nearestSlot,snapWidth,numbered};

},
"features/annotations.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,MarkdownView,Modal,Notice,Setting,TFile,editorLivePreviewField}=require('obsidian');
const {ViewPlugin,Decoration,WidgetType}=require('@codemirror/view');
let syntaxTree=null;
try{({syntaxTree}=require('@codemirror/language'));}catch{}
const Core=__awRequire("core.js");
const Format=__awRequire("features/annotation-format.js");
const Center=__awRequire("features/annotation-center.js");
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

},
"features/annotation-format.js":(module,exports,__awRequire)=>{
'use strict';
// Handwritten annotations: ==target=={note} or ==target=={note|options}. The braces sit right
// after the closing == with no space, on one line. The note is up to 80 characters; options
// after the last "|" set where the note sits, its colour and its line:
//   position  右下 (default) 下 左下 右上 上 左上, or the arrows ↘ ↓ ↙ ↗ ↑ ↖
//   colour    蓝 (default) 中性 琥珀 橙 绿 红 紫 彩虹, or #rgb / #rrggbb
//   line      双线 (default) 虚线 实线 波浪 螺旋
//   无高亮     the target keeps no tinted background
// Text after a "|" that isn't all options belongs to the note. Nothing here touches the DOM.
const MAX_NOTE=80;
const DIRECTIONS=[
  {id:'nw',arrow:'↖',label:'左上'},{id:'n',arrow:'↑',label:'上'},{id:'ne',arrow:'↗',label:'右上'},
  {id:'sw',arrow:'↙',label:'左下'},{id:'s',arrow:'↓',label:'下'},{id:'se',arrow:'↘',label:'右下'},
];
const COLORS=[
  {id:'neutral',label:'中性'},{id:'amber',label:'琥珀'},{id:'orange',label:'橙'},
  {id:'blue',label:'蓝'},{id:'green',label:'绿'},{id:'red',label:'红'},
  {id:'purple',label:'紫'},{id:'rainbow',label:'彩虹'},
];
const LINES=[
  {id:'double',label:'双线'},{id:'dashed',label:'虚线'},{id:'solid',label:'实线'},
  {id:'wavy',label:'波浪'},{id:'spiral',label:'螺旋'},
];
const DEFAULTS={dir:'se',color:'blue',custom:null,line:'double',highlight:true};
const STYLE_KEYS=['dir','color','custom','line','highlight'];
const SPEC_KEYS=['note',...STYLE_KEYS];
const sameStyle=(a,b)=>Boolean(a&&b)&&STYLE_KEYS.every(k=>a[k]===b[k]);
const sameSpec=(a,b)=>Boolean(a&&b)&&SPEC_KEYS.every(k=>a[k]===b[k]);
const HEX=/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NO_HIGHLIGHT=['无高亮','不高亮'];

// One option word, or null when the word isn't an option.
function option(word){
  const dir=DIRECTIONS.find(d=>d.arrow===word||d.label===word);
  if(dir)return {dir:dir.id};
  const color=COLORS.find(c=>c.label===word||c.label+'色'===word);
  if(color)return {color:color.id,custom:null};
  if(HEX.test(word))return {color:'custom',custom:word.toLowerCase()};
  const line=LINES.find(l=>l.label===word);
  if(line)return {line:line.id};
  if(NO_HIGHLIGHT.includes(word))return {highlight:false};
  return null;
}
const HIGHLIGHT_EMOJI=/^(?:[\u{1F534}\u{1F7E0}\u{1F7E1}\u{1F7E2}\u{1F535}\u{1F7E3}\u26AB\u26AA\u{1F90E}\u{1FA77}\u{1F7E5}\u{1F7E7}\u{1F7E8}\u{1F7E9}\u{1F7E6}\u{1F7EA}\u2B1B\u2B1C]\uFE0F?\s*)/u;
const stripMathSyntax=s=>String(s||'')
  .replace(/(?<!\\)\$\$((?:\\.|[^$\\])+?)(?<!\\)\$\$|(?<!\\)\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)(?<!\\)\$/g,(_m,a,b)=>(a??b??'')
    .replace(/\\([a-zA-Z]+|[\\`*_{}[\]()#+\-.!~|$])/g,'$1')
    .replace(/[\^_{}\u2061-\u2064\s]+/g,''));
const unescNote=s=>String(s||'').replace(/\\([\\`*_{}[\]()#+\-.!~|$])/g,'$1');
const plainNote=s=>normalizeTargetForMatch(s).replace(/\\([a-zA-Z]+|[\\`*_{}[\]()#+\-.!~|$])/g,'$1').replace(/[\u2061-\u2064\s]+/g,'');
const matchesSpec=(raw,rendered)=>Boolean(raw&&rendered)&&SPEC_KEYS.every(k=>k==='note'?(raw.note===rendered.note||unescNote(raw.note)===unescNote(rendered.note)||plainNote(raw.note)===plainNote(rendered.note)):raw[k]===rendered[k]);
// Split/rejoin preserving each line's original EOL so mixed CRLF/LF documents stay aligned on rewrite.
function splitLines(text){
  const source=String(text||''),lines=[],eols=[];
  let start=0;
  for(const m of source.matchAll(/\r\n|\n/g)){
    lines.push(source.slice(start,m.index));
    eols.push(m[0]);
    start=m.index+m[0].length;
  }
  lines.push(source.slice(start));
  return {lines,eols,defaultEol:eols.includes('\r\n')?'\r\n':'\n'};
}
function joinLines(lines,eols,defaultEol='\n'){
  let out='';
  for(let i=0;i<lines.length;i++){
    out+=lines[i];
    if(i<lines.length-1)out+=eols[i]??defaultEol;
  }
  return out;
}
function spliceLines(text,lineStart,lineEnd,updated){
  const {lines,eols,defaultEol}=splitLines(text);
  const oldCount=lineEnd-lineStart+1;
  const newEols=updated.length>1?Array(updated.length-1).fill(defaultEol):[];
  lines.splice(lineStart,oldCount,...updated);
  eols.splice(lineStart,Math.max(0,oldCount-1),...newEols);
  if(eols.length>Math.max(0,lines.length-1))eols.length=Math.max(0,lines.length-1);
  return joinLines(lines,eols,defaultEol);
}
// In GFM table rows (including inside > [!table] callouts), escape "|" inside "{...}" as "\|"
// so styled annotations never split table columns.
function adaptReplacementForLine(line,replacement){
  if(!replacement||!replacement.includes('|')||!/^\s*(?:>\s*)*\|/.test(String(line||'')))return replacement;
  return replacement.replace(/(?<!\\)\|/g,'\\|');
}
// Split trailing "|options" off a plain text tail when every token after the last "|" is a valid option.
function splitBodyOptions(body){
  let notePart=String(body??''),spec={...DEFAULTS},hasOptions=false;
  const bar=notePart.lastIndexOf('|');
  if(bar>=0){
    const words=notePart.slice(bar+1).trim().split(/\s+/).filter(Boolean);
    const options=words.map(option);
    if(words.length&&options.every(Boolean)){
      notePart=notePart.slice(0,bar>0&&notePart[bar-1]==='\\'?bar-1:bar);
      for(const o of options)Object.assign(spec,o);
      hasOptions=true;
    }
  }
  return {notePart,spec,hasOptions};
}
// "note|options" (the text inside the braces) to a full annotation, or null.
function parseBody(body){
  const {notePart,spec}=splitBodyOptions(body);
  const note=notePart.replace(/\\\|/g,'|').trim();
  if(!note||note.length>MAX_NOTE)return null;
  return {...spec,note};
}
// Braces, with up to 80 characters of note and room for a few options.
const BODY='[^{}\\n]{1,120}';
const NOTE=new RegExp(`^\\{(${BODY})\\}`);
// Allow single "=" inside ==target== (e.g. equations, query params) while rejecting leading "="
// (so back-to-back ==a====b=={note} anchors cleanly on "b") and rejecting "==".
const HIGHLIGHT_OPEN=/==([^=\n](?:[^=\n]|=(?!=))*)==(?=\{)/g;

// Reading view: the text that follows a rendered <mark>.
function parseAnnotation(text) {
  const m=NOTE.exec(text||'');
  const spec=m&&parseBody(m[1]);
  return spec?{...spec,rest:text.slice(m[0].length)}:null;
}
// Live Preview / source scanner: locate ==target== in `text` (which may have code/comments/math
// masked to spaces) while reading the brace body from unmasked `rawText` so inline code or math
// inside {note} is preserved intact.
function findAnnotations(text, offset=0, rawText=text) {
  const found=[],src=String(rawText??text);
  let pos=0;
  HIGHLIGHT_OPEN.lastIndex=0;
  for(let m;(m=HIGHLIGHT_OPEN.exec(text));){
    if(m.index<pos)continue;
    if(isEscaped(src,m.index)||isEscaped(src,m.index+m[0].length-2)){
      HIGHLIGHT_OPEN.lastIndex=m.index+2;
      continue;
    }
    const braceStart=m.index+m[0].length;
    const brace=NOTE.exec(src.slice(braceStart));
    if(!brace)continue;
    const spec=parseBody(brace[1]);
    if(!spec)continue;
    const markFrom=offset+m.index,targetFrom=markFrom+2,targetTo=targetFrom+m[1].length;
    const from=targetTo+2,to=from+brace[0].length;
    found.push({...spec,markFrom,targetFrom,targetTo,from,to});
    pos=braceStart+brace[0].length;
    HIGHLIGHT_OPEN.lastIndex=pos;
  }
  return found;
}
// The braces for an annotation; defaults are left out, so a plain note stays {note}.
function formatAnnotation(spec){
  const s={...DEFAULTS,...spec},note=String(s.note||'').replace(/[{}\r\n]+/g,' ').trim().slice(0,MAX_NOTE);
  if(!note)throw Error('请填写标注内容。');
  const words=[];
  if(s.dir!==DEFAULTS.dir)words.push(DIRECTIONS.find(d=>d.id===s.dir)?.label??DIRECTIONS.find(d=>d.id===DEFAULTS.dir).label);
  if(s.color==='custom'&&HEX.test(s.custom||''))words.push(s.custom.toLowerCase());
  else if(s.color!==DEFAULTS.color&&COLORS.some(c=>c.id===s.color))words.push(COLORS.find(c=>c.id===s.color).label);
  if(s.line!==DEFAULTS.line&&LINES.some(l=>l.id===s.line))words.push(LINES.find(l=>l.id===s.line).label);
  if(s.highlight===false)words.push(NO_HIGHLIGHT[0]);
  // A note that itself ends in "|option" would be misread; spell out the default position then.
  if(!words.length&&note.includes('|')&&parseBody(note)?.note!==note)words.push(DIRECTIONS.find(d=>d.id===DEFAULTS.dir).label);
  return `{${note}${words.length?'|'+words.join(' '):''}}`;
}
// Classes for the highlighted target. Every annotation is pinned off its target's box, so a
// short target is kept on one line (it wraps to the next line as a whole): split over two lines,
// its box would span both and the note would drift. Targets longer than KEEP characters wrap
// normally, so they never overflow.
const KEEP=24;
function targetClasses(spec,target){
  const keep=target!=null&&[...String(target)].length<=KEEP;
  return ['aw-annot-target','aw-annot-c-'+spec.color].concat(spec.highlight?[]:['aw-annot-plain'],['aw-annot-holds'],keep?['aw-annot-keep']:[]);
}
// Visual width in the note's own em; pinned notes wrap at 13.5em and reserve room per line.
function noteLines(note){
  let em=0;
  for(const ch of String(note||''))em+=ch.codePointAt(0)>0x2e7f?1:0.56;
  return Math.min(6,Math.max(1,Math.ceil(em/13)));
}
const LEADER_PATHS={
  double:['M3.8 4.7 Q17.5 6.7 31.5 4.5','M4.2 7.3 Q17.8 9.3 31.5 7.2'],
  dashed:['M3.4 5.9 Q17.5 8.1 31.5 5.8'],
  solid:['M3.4 5.9 Q17.5 8.1 31.5 5.8'],
  wavy:['M3.6 6 C7.2 2.9,10.6 9.1,14.2 6 C17.8 2.9,21.2 9.1,24.8 6 C27.4 3.8,29.6 7.5,31.5 6'],
  spiral:['M3.5 6 C9.5 6.8,16.5 8.8,19.2 6.8 C21.4 5.1,20.4 1.6,17.2 1.6 C14 1.6,13.2 5.4,15.8 7.5 C19.2 10.1,26.2 7.4,31.5 5.9'],
};
// The note as a plain tree ({tag, cls, attrs, text, children, svg}); the plugin turns it into
// DOM and the preview script into HTML, so both draw the same thing.
function noteTree(spec){
  const lines=noteLines(spec.note);
  const strokes=LEADER_PATHS[spec.line]||LEADER_PATHS.double;
  const leader={tag:'svg',svg:true,attrs:{class:'aw-annot-arrow',viewBox:'0 0 32 12','aria-hidden':'true'},children:[
    {tag:'path',svg:true,attrs:{d:'M8.6 2.3 Q5.3 4.2 2.3 5.8 Q5.2 7.7 8.2 10',class:'aw-annot-head'}},
    ...strokes.map(d=>({tag:'path',svg:true,attrs:{d,class:'aw-annot-line'}})),
  ]};
  const text={tag:'span',cls:'aw-annot-text',text:spec.note};
  const children=[{tag:'span',cls:'aw-annot-room',attrs:{'aria-hidden':'true'}},{tag:'span',cls:'aw-annot-pin',children:[leader,text]}];
  const cls=['aw-annot','aw-annot-'+spec.dir,'aw-annot-'+spec.line,'aw-annot-c-'+spec.color,'aw-annot-pinned'];
  if(lines>1)cls.push('aw-annot-l'+lines);
  // A pinned note starts with a word joiner (U+2060): no line break between the target's last
  // character and the note's room block, so the room stays on the target's line.
  return {tag:'span',text:'\u2060',cls:cls.join(' '),
    attrs:{title:'标注：'+spec.note},color:spec.color==='custom'?spec.custom:null,children};
}
function isEscaped(s,idx){
  let slashes=0;
  for(let k=idx-1;k>=0&&s[k]==='\\';k--)slashes++;
  return slashes%2===1;
}
// CommonMark inline code spans: a run of N backticks closes only at the next run of exact length N.
// Backslash-escaped backticks outside a code span remain literal text.
function scanCodeSpans(s,onSpan){
  let i=0,out='';
  while(i<s.length){
    if(s[i]!=='`'||isEscaped(s,i)){out+=s[i++];continue;}
    let n=0;while(i+n<s.length&&s[i+n]==='`')n++;
    let j=i+n,found=-1;
    while(j<s.length){
      if(s[j]!=='`'){j++;continue;}
      let m=0;while(j+m<s.length&&s[j+m]==='`')m++;
      if(m===n){found=j;break;}
      j+=m;
    }
    if(found>=0){out+=onSpan(s.slice(i,found+n),s.slice(i+n,found));i=found+n;}
    else{out+=s.slice(i,i+n);i+=n;}
  }
  return out;
}
function countUnescapedDoubleDollar(s){
  let count=0;
  for(let i=0;i+1<s.length;i++){
    if(s[i]==='$'&&s[i+1]==='$'&&!isEscaped(s,i)){count++;i++;}
  }
  return count;
}
const hasUnescapedDoubleDollar=s=>countUnescapedDoubleDollar(s)>0;
// Mask inline code spans, inline math ($...$ / $$...$$), and Obsidian (%%...%%) / HTML (<!--...-->)
// comments in one left-to-right pass, preserving character offsets: backticks inside math or active
// comments never pair across spans, escaped \` / \$ / \%% / \<!-- stays literal, closing "$" followed
// by a digit is rejected (so currency like ($5)...($10) stays plain text), and mid-line "%%" without
// a closing "%%" on the same line stays literal (matching Obsidian's remark tokenizer).
function maskLineCodeAndComments(line,state,contentStart=0,meta=null){
  let i=0,out='',seenContent=false;
  const markContent=at=>{if(at>=contentStart){seenContent=true;if(meta)meta.hasContent=true;}};
  while(i<line.length){
    if(state.obs){
      const end=line.indexOf('%%',i);
      if(end<0){out+=' '.repeat(line.length-i);break;}
      out+=' '.repeat(end+2-i);i=end+2;state.obs=false;continue;
    }
    if(state.html){
      const end=line.indexOf('-->',i);
      if(end<0){out+=' '.repeat(line.length-i);break;}
      out+=' '.repeat(end+3-i);i=end+3;state.html=false;continue;
    }
    if(line[i]==='`'&&!isEscaped(line,i)){
      let n=0;while(i+n<line.length&&line[i+n]==='`')n++;
      let j=i+n,found=-1;
      while(j<line.length){
        if(line[j]!=='`'){j++;continue;}
        let m=0;while(j+m<line.length&&line[j+m]==='`')m++;
        if(m===n){found=j;break;}
        j+=m;
      }
      markContent(i);
      if(found>=0){out+=' '.repeat(found+n-i);i=found+n;continue;}
      out+=line.slice(i,i+n);i+=n;continue;
    }
    if(line[i]==='$'&&!isEscaped(line,i)){
      markContent(i);
      if(line[i+1]==='$'){
        let j=i+2,found=-1;
        while(j+1<line.length){
          if(line[j]==='\\'){j+=2;continue;}
          if(line[j]==='$'&&line[j+1]==='$'){found=j;break;}
          j++;
        }
        if(found>i+2){out+=' '.repeat(found+2-i);i=found+2;continue;}
        out+='$$';i+=2;continue;
      }
      if(i+1<line.length&&!/\s/.test(line[i+1])){
        let j=i+1,found=-1;
        while(j<line.length){
          if(line[j]==='\\'){j+=2;continue;}
          if(line[j]==='$'&&!/\s/.test(line[j-1])&&!(j+1<line.length&&/[0-9]/.test(line[j+1]))){
            found=j;break;
          }
          j++;
        }
        if(found>=0){out+=' '.repeat(found+1-i);i=found+1;continue;}
      }
      out+='$';i++;continue;
    }
    if(line.startsWith('%%',i)&&!isEscaped(line,i)){
      const close=line.indexOf('%%',i+2);
      if(close>=0){out+=' '.repeat(close+2-i);i=close+2;continue;}
      if(!seenContent){out+='  ';i+=2;state.obs=true;continue;}
      markContent(i);out+='%%';i+=2;continue;
    }
    if(line.startsWith('<!--',i)&&!isEscaped(line,i)){out+='    ';i+=4;state.html=true;continue;}
    if(!/\s/.test(line[i]))markContent(i);
    out+=line[i++];
  }
  return out;
}
// Replace inline code, inline math and comments with equal-length spaces so character offsets stay exact.
function maskVerbatimInLine(line){
  return maskLineCodeAndComments(String(line||''),{obs:false,html:false});
}
function stripBlockquote(raw){
  let s=String(raw||''),depth=0,prefixLen=0,virtual=0;
  while(true){
    const m=/^[ \t]{0,3}>/.exec(s);
    if(!m)break;
    let cols=0;
    for(let i=0;i<m[0].length-1;i++)cols+=s[i]==='\t'?(4-(cols%4)):1;
    if(cols>=4)break;
    depth++;
    const consumed=m[0].length;
    const fromVirtual=Math.min(virtual,consumed-1);
    prefixLen+=consumed-fromVirtual;
    virtual=0;
    let rest=s.slice(consumed);
    if(rest[0]===' '){rest=rest.slice(1);prefixLen+=1;}
    else if(rest[0]==='\t'){rest='   '+rest.slice(1);prefixLen+=1;virtual=3;}
    s=rest;
  }
  return {depth,body:s,prefixLen};
}
function stripContBlockquote(raw,listIndent){
  if(!(listIndent>0))return stripBlockquote(raw);
  let cols=0,idx=0;
  while(idx<raw.length&&cols<listIndent&&(raw[idx]===' '||raw[idx]==='\t')){
    const step=raw[idx]==='\t'?(4-(cols%4)):1;
    if(cols+step>listIndent)break;
    cols+=step;idx++;
  }
  return stripBlockquote(raw.slice(idx));
}
function leadingIndent(s){
  let cols=0,idx=0;
  while(idx<s.length&&(s[idx]===' '||s[idx]==='\t')){
    cols+=s[idx]==='\t'?(4-(cols%4)):1;
    idx++;
  }
  return {cols,idx};
}
function listMarkerContentCols(body,indentCols,idx){
  const m=/^(?:[-*+]|\d+[.)])([ \t]+)/.exec(body.slice(idx));
  if(!m)return null;
  let cols=indentCols+m[0].length-m[1].length;
  for(const ch of m[1])cols+=ch==='\t'?(4-(cols%4)):1;
  return cols;
}
function createBlockState(){
  return {fence:null,mathBlock:null,inParagraph:false,listIndents:[],prevQuoteDepth:0,commentState:{obs:false,html:false}};
}
// Advance Markdown block/comment state by one line. Returns the equal-length masked line when
// annotations are allowed on this line, or null when the line is inside verbatim block syntax.
function stepBlockLine(state,raw,{mask=true}={}){
  const {depth:quoteDepth,body,prefixLen}=stripBlockquote(raw);
  if(state.fence){
    const fq=state.fence.listIndent?stripContBlockquote(raw,state.fence.listIndent):{depth:quoteDepth,body};
    if(fq.depth<state.fence.quotes){
      state.fence=null;
      state.inParagraph=false;
      state.listIndents.length=0;
      state.prevQuoteDepth=quoteDepth;
    }else{
      if(fq.depth===state.fence.quotes){
        const {cols:indent,idx}=leadingIndent(fq.body);
        const tail=fq.body.slice(idx);
        let k=0;while(k<tail.length&&tail[k]===state.fence.char)k++;
        if(indent-state.fence.baseIndent<4&&k>=state.fence.len&&!tail.slice(k).trim()){
          state.fence=null;state.inParagraph=false;return null;
        }
      }
      return null;
    }
  }
  if(quoteDepth!==state.prevQuoteDepth){
    state.inParagraph=false;
    state.listIndents.length=0;
    state.prevQuoteDepth=quoteDepth;
  }
  if(state.mathBlock){
    const mq=state.mathBlock.listIndent?stripContBlockquote(raw,state.mathBlock.listIndent):{depth:quoteDepth,body};
    if(mq.depth<state.mathBlock.quotes){state.mathBlock=null;}
    else{
      const bodyNoCode=scanCodeSpans(mq.body,full=>' '.repeat(full.length));
      if(hasUnescapedDoubleDollar(bodyNoCode)){state.mathBlock=null;state.inParagraph=false;}
      return null;
    }
  }
  const wasInComment=state.commentState.obs||state.commentState.html;
  if(!wasInComment){
    if(!body.trim()){state.inParagraph=false;return null;}
    const {cols:indent,idx}=leadingIndent(body);
    const rest=body.slice(idx);
    const isHeading=/^#{1,6}(?:\s|$)/.test(rest);
    const isHr=/^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(rest);
    const isTable=rest.startsWith('|');
    const fenceOpen=/^(`{3,}|~{3,})(.*)$/.exec(rest);
    const isFenceOpen=Boolean(fenceOpen&&!(fenceOpen[1][0]==='`'&&fenceOpen[2].includes('`')));
    const isMathCandidate=rest.startsWith('$$');
    const markerCols=isHr?null:listMarkerContentCols(body,indent,idx);
    const isList=markerCols!==null;
    if(!state.inParagraph||isHeading||isHr||isTable||isFenceOpen||isMathCandidate||isList){
      while(state.listIndents.length&&state.listIndents[state.listIndents.length-1]>indent)state.listIndents.pop();
    }
    const baseIndent=state.listIndents.length?state.listIndents[state.listIndents.length-1]:0;
    const effIndent=indent-baseIndent;
    // Indented code blocks take precedence over $$ math and fenced code openers.
    if(!state.inParagraph&&effIndent>=4)return null;
    if(effIndent<4&&isMathCandidate){
      const bodyNoCode=scanCodeSpans(body,full=>' '.repeat(full.length));
      if(countUnescapedDoubleDollar(bodyNoCode)%2===1){state.mathBlock={quotes:quoteDepth};state.inParagraph=false;return null;}
    }
    if(effIndent<4&&isFenceOpen){
      state.fence={char:fenceOpen[1][0],len:fenceOpen[1].length,quotes:quoteDepth,baseIndent};
      state.inParagraph=false;
      return null;
    }
    if(isList){
      state.listIndents.push(markerCols);
      let afterMarker=rest.replace(/^(?:[-*+]|\d+[.)])[ \t]+/,'');
      let subQuotes=quoteDepth,subBase=markerCols,listIndent=0;
      while(true){
        const bq=stripBlockquote(afterMarker);
        if(bq.depth>0){
          subQuotes+=bq.depth;
          if(!listIndent)listIndent=subBase;
          const {cols:bi,idx:bidx}=leadingIndent(bq.body);
          if(bi>=4){afterMarker='';break;}
          subBase=0;afterMarker=bq.body.slice(bidx);continue;
        }
        const subCols=listMarkerContentCols(afterMarker,0,0);
        if(subCols!==null){
          subBase+=subCols;
          afterMarker=afterMarker.replace(/^(?:[-*+]|\d+[.)])[ \t]+/,'');
          continue;
        }
        break;
      }
      const mFence=/^(`{3,}|~{3,})(.*)$/.exec(afterMarker);
      if(mFence&&!(mFence[1][0]==='`'&&mFence[2].includes('`'))){
        state.fence={char:mFence[1][0],len:mFence[1].length,quotes:subQuotes,baseIndent:subBase,listIndent};
        state.inParagraph=false;
        return null;
      }
      if(afterMarker.startsWith('$$')){
        const afterNoCode=scanCodeSpans(afterMarker,full=>' '.repeat(full.length));
        if(countUnescapedDoubleDollar(afterNoCode)%2===1){state.mathBlock={quotes:subQuotes,listIndent};state.inParagraph=false;return null;}
      }
      state.inParagraph=true;
    }else if(isHeading||isHr||isTable){
      state.inParagraph=false;
    }else{
      state.inParagraph=true;
    }
  }
  if(!mask&&!wasInComment&&!raw.includes('%%')&&!raw.includes('<!--'))return '';
  const meta={hasContent:false};
  const masked=maskLineCodeAndComments(raw,state.commentState,prefixLen,meta);
  if(!meta.hasContent)state.inParagraph=false;
  else if(wasInComment&&!state.commentState.obs&&!state.commentState.html)state.inParagraph=true;
  return masked;
}
// Scan a Markdown document (or section), skipping YAML front matter, fenced & 4-space indented code
// (including inside blockquotes/callouts), $$ math blocks (standalone or with opening content),
// and single/multi-line Obsidian & HTML comments.
function collectNoteAnnotations(markdown,{allowFrontMatter=true}={}){
  const source=String(markdown||''),rawLines=source.split(/\r?\n/),out=[];
  const starts=[];
  let offset=0;
  for(const line of rawLines){
    starts.push(offset);
    offset+=line.length+(source[offset+line.length]==='\r'?2:1);
  }
  let i=0;
  const state=createBlockState();
  if(allowFrontMatter&&rawLines[0]?.trim()==='---'){
    let end=1;while(end<rawLines.length&&!/^(?:---|\.\.\.)\s*$/.test(rawLines[end]))end++;
    if(end<rawLines.length)i=end+1;
  }
  for(;i<rawLines.length;i++){
    const raw=rawLines[i],lineStart=starts[i];
    const masked=stepBlockLine(state,raw);
    if(masked===null)continue;
    for(const a of findAnnotations(masked,0,raw)){
      out.push({...a,lineIndex:i,docFrom:lineStart+a.markFrom,docTo:lineStart+a.to,target:raw.slice(a.targetFrom,a.targetTo)});
    }
  }
  return out;
}
// Scan visible line ranges of a CodeMirror document using the same block/comment state machine as
// collectNoteAnnotations, so multi-line %% / <!-- comments and fences stay exact across viewport edges.
function collectDocRangeAnnotations(doc,ranges){
  if(!doc||!ranges?.length)return [];
  const lineSpans=[];
  let maxLine=0;
  for(const {from,to} of ranges){
    const a=doc.lineAt(from).number,b=doc.lineAt(to).number;
    lineSpans.push([a,b]);
    if(b>maxLine)maxLine=b;
  }
  let startLine=1;
  if(doc.lines>=2&&doc.line(1).text.trim()==='---'){
    for(let n=2;n<=doc.lines;n++){
      if(/^(?:---|\.\.\.)\s*$/.test(doc.line(n).text)){startLine=n+1;break;}
    }
  }
  const state=createBlockState(),seen=new Map();
  for(let n=startLine;n<=maxLine&&n<=doc.lines;n++){
    const lineObj=doc.line(n),raw=lineObj.text;
    const visible=lineSpans.some(([a,b])=>n>=a&&n<=b);
    const masked=stepBlockLine(state,raw,{mask:visible});
    if(!visible||masked===null)continue;
    for(const a of findAnnotations(masked,lineObj.from,raw))seen.set(a.from,a);
  }
  return [...seen.values()].sort((x,y)=>x.markFrom-y.markFrom);
}
// Strip inline Markdown formatting so Reading View's mark.textContent matches source targets.
function plainTarget(raw){
  const codes=[];
  let text=scanCodeSpans(String(raw||''),(_full,inner)=>{
    const code=inner.length>=2&&inner.startsWith(' ')&&inner.endsWith(' ')&&inner.trim()?inner.slice(1,-1):inner;
    return `\u0000${codes.push(code)-1}\u0000`;
  });
  text=text.replace(/%%[\s\S]*?%%/g,'');
  text=text.replace(/!?\[\[([^\]]+)\]\]/g,(_m,inner)=>{
    const clean=inner.replace(/\\\|/g,'|'),bar=clean.lastIndexOf('|');
    if(bar>=0)return clean.slice(bar+1);
    const hash=clean.indexOf('#');
    if(hash===0)return clean.slice(1).replace(/#/g,' > ');
    if(hash>0)return clean.slice(0,hash)+' > '+clean.slice(hash+1).replace(/#/g,' > ');
    return clean;
  });
  for(let prev='';prev!==text;){
    prev=text;
    text=text.replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g,'$1');
  }
  const escapes=[];
  text=text.replace(/\\([\\`*_{}[\]()#+\-.!~|])/g,(_m,ch)=>`\u0001${escapes.push(ch)-1}\u0001`);
  for(let prev='';prev!==text;){
    prev=text;
    text=text
      .replace(/\*\*\*([^*]+?)\*\*\*/g,'$1')
      .replace(/(?<!\*)\*\*(?!\*)(?=\S)([^*]*?\S)\*\*/g,'$1')
      .replace(/(?<!\*)\*(?!\*)(?=\S)([^*]*?\S)\*/g,'$1')
      .replace(/___([^_]+?)___/g,'$1')
      .replace(/(^|[^A-Za-z0-9_])__(?!_)(?=\S)([^_]*?\S)__(?![A-Za-z0-9])/g,'$1$2')
      .replace(/(^|[^A-Za-z0-9_])_(?!_)(?=\S)([^_]*?\S)_(?![A-Za-z0-9])/g,'$1$2')
      .replace(/~~([^~]+?)~~/g,'$1');
  }
  return text
    .replace(/\u0001(\d+)\u0001/g,(_m,i)=>escapes[Number(i)]??'')
    .replace(/\u0000(\d+)\u0000/g,(_m,i)=>codes[Number(i)]??'');
}
const normalizeTargetForMatch=s=>stripMathSyntax(plainTarget(s).replace(HIGHLIGHT_EMOJI,'')).normalize('NFKC');
const matchesTarget=(rawTarget,target)=>rawTarget===target||plainTarget(rawTarget)===target||normalizeTargetForMatch(rawTarget)===normalizeTargetForMatch(target);

// Locate one annotation inside a full Markdown document by matching its recorded target/spec.
function findNoteAnnotationMatch(markdown,ref){
  const source=String(markdown||'');
  const hits=collectNoteAnnotations(source);
  const same=a=>a.target===ref.target&&sameSpec(a,ref);
  let hit=Number.isInteger(ref.docFrom)?hits.find(a=>a.docFrom===ref.docFrom&&same(a)):null;
  if(!hit&&Number.isInteger(ref.lineIndex)&&Number.isInteger(ref.markFrom))
    hit=hits.find(a=>a.lineIndex===ref.lineIndex&&a.markFrom===ref.markFrom&&same(a));
  if(!hit&&Number.isInteger(ref.lineIndex))hit=hits.find(a=>a.lineIndex===ref.lineIndex&&same(a));
  if(!hit){
    const bySpec=hits.filter(same);
    if(bySpec.length===1)hit=bySpec[0];
  }
  if(!hit)throw Error('标注内容已变化，请刷新后重试。');
  const braceStart=hit.docFrom+(hit.from-hit.markFrom);
  return {hit,braceStart,docTo:hit.docTo};
}
// Rewrite or remove one annotation inside a full Markdown document by matching its recorded target/spec.
function replaceNoteAnnotation(markdown,ref,replacement){
  const source=String(markdown||'');
  const {hit,braceStart,docTo}=findNoteAnnotationMatch(source,ref);
  const lineStart=source.lastIndexOf('\n',braceStart)+1,lineEnd=source.indexOf('\n',docTo);
  const line=source.slice(lineStart,lineEnd<0?source.length:lineEnd);
  const adapted=adaptReplacementForLine(line,replacement);
  return source.slice(0,braceStart)+adapted+source.slice(docTo);
}
// Locate one annotation inside a Markdown section, matching rendered target/spec first and falling
// back to exact section order when MathJax macros (e.g. \alpha -> α) or rich inline nodes differ from source.
function findSectionAnnotation(sectionText,target,oldSpec,ordinal,hint=null){
  const allHits=collectNoteAnnotations(sectionText,{allowFrontMatter:false});
  const hits=allHits.filter(a=>matchesTarget(a.target,target)&&matchesSpec(a,oldSpec));
  const exact=hits[ordinal]??(hits.length===1?hits[0]:null);
  if(exact)return exact;
  if(hint&&Number.isInteger(hint.sectionIndex)&&hint.sectionTotal===allHits.length&&hint.sectionIndex>=0&&hint.sectionIndex<allHits.length){
    const cand=allHits[hint.sectionIndex];
    if(cand&&sameStyle(cand,oldSpec)&&(matchesTarget(cand.target,target)||cand.target.includes('$')))return cand;
  }
  const styleHits=allHits.filter(a=>sameStyle(a,oldSpec)&&(matchesTarget(a.target,target)||a.target.includes('$'))&&(matchesSpec(a,oldSpec)||a.note.includes('$')));
  if(styleHits.length===1)return styleHits[0];
  return null;
}
// Rewrite or remove one annotation inside a Markdown section after verifying target and spec match.
function replaceSectionAnnotation(sectionText,target,oldSpec,ordinal,replacement,hint=null){
  const {lines,eols,defaultEol}=splitLines(sectionText);
  const hit=findSectionAnnotation(lines.join('\n'),target,oldSpec,ordinal,hint);
  if(!hit)throw Error('笔记内容已变化，请稍后重试。');
  const line=lines[hit.lineIndex];
  const adapted=adaptReplacementForLine(line,replacement);
  lines[hit.lineIndex]=line.slice(0,hit.from)+adapted+line.slice(hit.to);
  return joinLines(lines,eols,defaultEol);
}
// Next or previous annotation relative to (lineIndex, ch), wrapping cleanly at document ends.
function findAdjacentAnnotation(items,lineIndex,ch,direction='next'){
  if(!items?.length)return null;
  if(direction==='prev'){
    for(let i=items.length-1;i>=0;i--){
      const a=items[i];
      if(a.lineIndex<lineIndex||(a.lineIndex===lineIndex&&a.markFrom<ch))return a;
    }
    return items[items.length-1];
  }
  return items.find(a=>a.lineIndex>lineIndex||(a.lineIndex===lineIndex&&a.markFrom>ch))??items[0];
}
// Index of the visible rect closest to the vertical viewport center, or -1 if none are in view.
function findClosestVisibleIndex(rects,viewTop,viewBottom){
  if(!rects?.length||!(viewBottom>viewTop))return -1;
  const center=(viewTop+viewBottom)/2;
  let best=-1,bestDist=Infinity;
  for(let i=0;i<rects.length;i++){
    const r=rects[i];
    if(!r||r.bottom<viewTop||r.top>viewBottom)continue;
    const dist=Math.abs((r.top+r.bottom)/2-center);
    if(dist<bestDist){bestDist=dist;best=i;}
  }
  return best;
}
// Choose left/right margin or inline (null) for one Reading-view annotation.
// In "smart" mode, mid-line targets (36%–64%) stay inline so connectors never cut across body text.
function chooseMarginSide(dir,layout,avail,counts,targetRect,sizerRect){
  if(layout==='inline')return null;
  if(layout==='left')return avail.left?'left':null;
  if(layout==='right')return avail.right?'right':null;
  if(targetRect&&sizerRect&&sizerRect.width>0){
    const ratio=Math.max(0,Math.min(1,(targetRect.left+targetRect.width/2-sizerRect.left)/sizerRect.width));
    if(ratio<0.36)return avail.left?'left':avail.right?'right':null;
    if(ratio>0.64)return avail.right?'right':avail.left?'left':null;
    return null;
  }
  const prefer=dir==='nw'||dir==='sw'?'left':dir==='ne'||dir==='se'?'right':null;
  if(prefer&&avail[prefer])return prefer;
  if(avail.left&&avail.right)return (counts?.left||0)<=(counts?.right||0)?'left':'right';
  return avail.left?'left':avail.right?'right':null;
}
// Deterministic vertical stacking for margin notes on one side: top-down push, bottom-up pull, top clamp.
function distributeMarginNotes(notes,containerHeight,gap=12,pad=8){
  if(!notes?.length)return [];
  const sorted=[...notes].sort((a,b)=>a.desiredY-b.desiredY);
  const placed=[];
  let nextY=pad;
  for(const n of sorted){
    const maxY=Math.max(pad,containerHeight-pad-n.height);
    const y=Math.min(maxY,Math.max(nextY,n.desiredY));
    placed.push({...n,y});
    nextY=y+n.height+gap;
  }
  for(let i=placed.length-2;i>=0;i--){
    placed[i].y=Math.min(placed[i].y,placed[i+1].y-gap-placed[i].height);
  }
  if(placed[0].y<pad){
    placed[0].y=pad;
    for(let i=1;i<placed.length;i++){
      placed[i].y=Math.max(placed[i].y,placed[i-1].y+placed[i-1].height+gap);
    }
  }
  return placed;
}
const fmtNum=v=>Number(v.toFixed(1)).toString();
const fmtPt=p=>`${fmtNum(p.x)} ${fmtNum(p.y)}`;
// Smooth polyline through sampled points using quadratic midpoints.
function smoothPolyline(pts){
  if(pts.length<2)return '';
  let d=`M${fmtPt(pts[0])}`;
  for(let i=1;i<pts.length-1;i++){
    const mid={x:(pts[i].x+pts[i+1].x)/2,y:(pts[i].y+pts[i+1].y)/2};
    d+=` Q${fmtPt(pts[i])} ${fmtPt(mid)}`;
  }
  return `${d} L${fmtPt(pts[pts.length-1])}`;
}
// Evaluate a cubic Bezier point and unit tangent at parameter t in [0, 1].
function cubicAt(p0,c1,c2,p3,t){
  const u=1-t,uu=u*u,tt=t*t;
  const x=uu*u*p0.x+3*uu*t*c1.x+3*u*tt*c2.x+tt*t*p3.x;
  const y=uu*u*p0.y+3*uu*t*c1.y+3*u*tt*c2.y+tt*t*p3.y;
  const dx=3*uu*(c1.x-p0.x)+6*u*t*(c2.x-c1.x)+3*tt*(p3.x-c2.x);
  const dy=3*uu*(c1.y-p0.y)+6*u*t*(c2.y-c1.y)+3*tt*(p3.y-c2.y);
  const m=Math.hypot(dx,dy)||1;
  return {x,y,tx:dx/m,ty:dy/m};
}
// Open hand-drawn arrowhead pointing into `to` along unit arrival direction (ux, uy).
function arrowHeadAt(to,ux,uy){
  const nx=-uy,ny=ux;
  const back=(d,w)=>({x:to.x-ux*d+nx*w,y:to.y-uy*d+ny*w});
  const a=back(8.5,4.6),m1=back(3.6,2.1),m2=back(3.6,-2.1),b=back(8.5,-4.6);
  return `M${fmtPt(a)} Q${fmtPt(m1)} ${fmtPt(to)} Q${fmtPt(m2)} ${fmtPt(b)}`;
}
// Long SVG connector from margin note (from) to target (to), supporting all 5 line styles.
// attach: 'side' (edge-flush target) | 'top' | 'bottom' (inset target, routed in the margin to
// the inter-line gap first, then horizontally through whitespace so connectors never slash body text).
function buildMarginConnector(side,lineStyle,from,to,attach='side',gutterX=null){
  const dx=to.x-from.x,dy=to.y-from.y,len=Math.max(1,Math.hypot(dx,dy));
  const sign=side==='left'?1:-1;
  let evalAt,baseSvg,totalLen=len,maxWaveAmp=3.8;
  if(attach==='bottom'||attach==='top'){
    const gapY=to.y+(attach==='bottom'?8:-8);
    const minX=Math.min(from.x,to.x),maxX=Math.max(from.x,to.x);
    const rawGutter=Number.isFinite(gutterX)?gutterX:from.x+sign*Math.min(26,Math.abs(dx)*0.25);
    const gx=Math.max(minX,Math.min(maxX,rawGutter));
    const elbow={x:gx,y:gapY};
    const marginDx=gx-from.x,colDx=to.x-gx;
    const a1={x:from.x+marginDx*0.5,y:from.y};
    const a2={x:gx-sign*Math.min(18,Math.abs(marginDx)*0.6),y:gapY};
    const b1={x:gx+colDx*0.45,y:gapY};
    const b2={x:to.x-sign*Math.min(12,Math.abs(colDx)*0.3),y:gapY};
    const len1=Math.max(1,Math.hypot(gx-from.x,gapY-from.y));
    const len2=Math.max(1,Math.hypot(to.x-gx,to.y-gapY));
    totalLen=len1+len2;
    const split=len1/totalLen;
    evalAt=t=>{
      if(t<=split)return cubicAt(from,a1,a2,elbow,split>0?t/split:0);
      return cubicAt(elbow,b1,b2,to,split<1?(t-split)/(1-split):1);
    };
    baseSvg=`M${fmtPt(from)} C${fmtPt(a1)} ${fmtPt(a2)} ${fmtPt(elbow)} C${fmtPt(b1)} ${fmtPt(b2)} ${fmtPt(to)}`;
    maxWaveAmp=2.4;
  }else{
    const bend=Math.max(-22,Math.min(22,(dy>=0?1:-1)*Math.min(10,Math.abs(dy)*0.12+6)));
    const c1={x:from.x+dx*0.36,y:from.y+bend};
    const c2={x:from.x+dx*0.72,y:to.y-bend*0.6};
    evalAt=t=>cubicAt(from,c1,c2,to,t);
    baseSvg=`M${fmtPt(from)} C${fmtPt(c1)} ${fmtPt(c2)} ${fmtPt(to)}`;
  }
  const endT=evalAt(0.985);
  const head=arrowHeadAt(to,endT.tx,endT.ty);
  const offsetCurve=off=>{
    if(!off)return baseSvg;
    const steps=attach==='side'?18:28,pts=[];
    for(let i=0;i<=steps;i++){
      const p=evalAt(i/steps);
      pts.push({x:p.x-p.ty*off,y:p.y+p.tx*off});
    }
    return smoothPolyline(pts);
  };
  if(lineStyle==='double')return {lines:[offsetCurve(-1.5),offsetCurve(1.5)],head,dashed:true};
  if(lineStyle==='dashed')return {lines:[offsetCurve(0)],head,dashed:true};
  if(lineStyle==='solid')return {lines:[offsetCurve(0)],head,dashed:false};
  if(lineStyle==='wavy'){
    const waves=Math.max(2,Math.round(totalLen/28)),samples=waves*8,pts=[];
    for(let i=0;i<=samples;i++){
      const t=i/samples,p=evalAt(t),env=Math.sin(t*Math.PI);
      const across=Math.sin(t*waves*Math.PI*2)*maxWaveAmp*env;
      pts.push({x:p.x-p.ty*across,y:p.y+p.tx*across});
    }
    return {lines:[smoothPolyline(pts)],head,dashed:false};
  }
  if(lineStyle==='spiral'){
    const turns=Math.min(2.4,Math.max(1.2,totalLen/125));
    const amp=Math.min(attach==='side'?11:5.5,Math.max(attach==='side'?5.5:3.2,totalLen*0.032));
    const alongR=Math.min(totalLen*0.08,(totalLen/turns)*0.28),samples=Math.max(40,Math.ceil(turns*22)),pts=[];
    for(let i=0;i<=samples;i++){
      const t=i/samples,p=evalAt(t),ang=t*turns*Math.PI*2,rad=Math.sin(t*Math.PI)*(0.4+t*0.6);
      const along=Math.sin(ang)*alongR*rad,across=Math.cos(ang)*amp*rad;
      pts.push({x:p.x+p.tx*along-p.ty*across,y:p.y+p.ty*along+p.tx*across});
    }
    return {lines:[smoothPolyline(pts)],head,dashed:false};
  }
  return {lines:[offsetCurve(0)],head,dashed:false};
}
// Markdown list of all annotations in a note for copying or review.
function formatAnnotationSummary(title,items){
  const heading=`## 标注汇总：${String(title||'当前笔记').trim()||'当前笔记'}`;
  if(!items?.length)return `${heading}\n\n（暂无标注）`;
  const rows=items.map((a,idx)=>{
    const dir=DIRECTIONS.find(d=>d.id===a.dir)?.label||'右下';
    return `${idx+1}. **${a.target}**（${dir}）：${a.note} *(第 ${a.lineIndex+1} 行)*`;
  });
  return `${heading}\n\n${rows.join('\n')}`;
}
module.exports={parseAnnotation,findAnnotations,formatAnnotation,parseBody,splitBodyOptions,targetClasses,noteLines,noteTree,maskVerbatimInLine,collectNoteAnnotations,collectDocRangeAnnotations,plainTarget,matchesTarget,matchesSpec,splitLines,joinLines,spliceLines,adaptReplacementForLine,findNoteAnnotationMatch,replaceNoteAnnotation,findSectionAnnotation,replaceSectionAnnotation,findAdjacentAnnotation,findClosestVisibleIndex,chooseMarginSide,distributeMarginNotes,buildMarginConnector,formatAnnotationSummary,sameStyle,sameSpec,DIRECTIONS,COLORS,LINES,DEFAULTS,MAX_NOTE,KEEP};

},
"features/annotation-center.js":(module,exports,__awRequire)=>{
'use strict';
const {ItemView,setIcon}=require('obsidian');
const Format=__awRequire("features/annotation-format.js");
const {collectNoteAnnotations,DIRECTIONS,COLORS}=Format;

const CENTER_VIEW='aw-annotation-center';
const CENTER_NAME='标注中心';
const CENTER_ICON='message-square-text';
const INDEX_BATCH=24;

// Incremental cross-vault index of Markdown annotations with per-path revision guards.
class VaultAnnotationIndex{
  constructor(readFile){
    this.readFile=readFile;
    this.files=new Map();
    this.revisions=new Map();
  }
  async rebuild(files){
    const current=new Set(files.map(f=>f.path));
    for(const path of [...this.files.keys()])if(!current.has(path))this.remove(path);
    for(let i=0;i<files.length;i+=INDEX_BATCH){
      await Promise.all(files.slice(i,i+INDEX_BATCH).map(f=>this.update(f).catch(()=>{})));
    }
  }
  async update(file,source){
    const path=file?.path;
    if(!path)return;
    const rev=(this.revisions.get(path)||0)+1;
    this.revisions.set(path,rev);
    let raw;
    try{raw=source!==undefined?source:await this.readFile(file);}
    catch(error){
      if(this.revisions.get(path)===rev)this.remove(path);
      throw error;
    }
    if(this.revisions.get(path)!==rev)return;
    const livePath=file.path||path;
    if(livePath!==path)return;
    const items=collectNoteAnnotations(raw);
    if(items.length)this.files.set(path,{file:{path,basename:file.basename||path.split('/').pop().replace(/\.md$/i,'')},items});
    else this.files.delete(path);
  }
  remove(path){
    this.revisions.set(path,(this.revisions.get(path)||0)+1);
    this.files.delete(path);
  }
  rename(oldPath,file){
    const prev=this.files.get(oldPath);
    this.remove(oldPath);
    if(!prev||!file?.path)return;
    this.revisions.set(file.path,(this.revisions.get(file.path)||0)+1);
    this.files.set(file.path,{file:{path:file.path,basename:file.basename||file.path.split('/').pop().replace(/\.md$/i,'')},items:prev.items});
  }
  entries(){
    const out=[];
    for(const {file,items} of this.files.values()){
      for(const item of items)out.push({file,item});
    }
    out.sort((a,b)=>a.file.path.localeCompare(b.file.path)||a.item.docFrom-b.item.docFrom);
    return out;
  }
}

function filterAnnotationEntries(entries,query='',color='all'){
  const terms=String(query||'').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (entries||[]).filter(entry=>{
    const a=entry.item;
    if(color&&color!=='all'&&a.color!==color)return false;
    if(!terms.length)return true;
    const haystack=`${a.target}\n${a.note}\n${entry.file?.path||''}`.toLowerCase();
    return terms.every(t=>haystack.includes(t));
  });
}

function folderOf(path){
  const i=String(path||'').lastIndexOf('/');
  return i>0?path.slice(0,i):'';
}

class AnnotationCenterView extends ItemView{
  constructor(leaf,owner){
    super(leaf);
    this.owner=owner;
    this.scope='current';
    this.query='';
    this.color='all';
    this.currentFile=null;
    this.currentItems=[];
    this.vaultEntries=[];
    this.vaultLoading=false;
    this.active=null;
    this.renderedScope=null;
  }
  getViewType(){return CENTER_VIEW;}
  getDisplayText(){return CENTER_NAME;}
  getIcon(){return CENTER_ICON;}
  async onOpen(){
    const root=this.contentEl;
    root.empty();
    root.addClass('aw-ac');
    root.addClass('aw-annot-center');
    this.buildChrome(root);
    this.renderList();
    this.owner.onCenterOpened(this);
  }
  async onClose(){
    this.listEl=null;this.countEl=null;this.scopeBtns=null;this.searchEl=null;this.colorEl=null;this.copyBtn=null;
    this.contentEl.empty();
  }
  buildChrome(root){
    const head=root.createDiv({cls:'aw-ac-head'});
    const titleRow=head.createDiv({cls:'aw-ac-title-row'});
    const title=titleRow.createDiv({cls:'aw-ac-title'});
    setIcon(title.createSpan({cls:'aw-ac-title-icon'}),CENTER_ICON);
    title.createSpan({text:CENTER_NAME});
    this.countEl=title.createSpan({cls:'aw-ac-count',text:'0'});
    this.copyBtn=titleRow.createEl('button',{cls:'aw-ac-tool',attr:{type:'button','aria-label':'复制当前列表汇总',title:'复制 Markdown 汇总'}});
    setIcon(this.copyBtn.createSpan({cls:'aw-ac-tool-icon'}),'copy');
    this.copyBtn.createSpan({text:'复制汇总'});
    this.copyBtn.addEventListener('click',()=>void this.copyVisibleSummary());

    const scopeBar=head.createDiv({cls:'aw-ac-scope',attr:{role:'group','aria-label':'标注范围'}});
    this.scopeBtns=[];
    for(const opt of [{id:'current',label:'当前笔记'},{id:'vault',label:'整个笔记库'}]){
      const btn=scopeBar.createEl('button',{cls:'aw-ac-scope-btn',text:opt.label,attr:{type:'button'}});
      btn.dataset.scope=opt.id;
      btn.setAttribute('aria-pressed',String(this.scope===opt.id));
      btn.addEventListener('click',()=>{
        if(this.scope===opt.id)return;
        this.scope=opt.id;
        for(const b of this.scopeBtns)b.setAttribute('aria-pressed',String(b.dataset.scope===this.scope));
        if(this.scope==='vault')void this.owner.ensureVaultIndex();
        this.renderList();
      });
      this.scopeBtns.push(btn);
    }

    const filters=head.createDiv({cls:'aw-ac-filters'});
    const searchWrap=filters.createDiv({cls:'aw-ac-search'});
    setIcon(searchWrap.createSpan({cls:'aw-ac-search-icon'}),'search');
    this.searchEl=searchWrap.createEl('input',{attr:{type:'search',placeholder:'搜索原文、标注或文件…','aria-label':'搜索标注'}});
    this.searchEl.value=this.query;
    this.searchEl.addEventListener('input',event=>{
      this.query=this.searchEl.value;
      if(!event.isComposing)this.renderList();
    });
    this.searchEl.addEventListener('compositionend',()=>{
      this.query=this.searchEl.value;
      this.renderList();
    });

    this.colorEl=filters.createEl('select',{cls:'dropdown aw-ac-color',attr:{'aria-label':'按颜色筛选'}});
    for(const opt of [{id:'all',label:'全部颜色'},...COLORS,{id:'custom',label:'自定义'}]){
      const o=this.colorEl.createEl('option',{text:opt.label,attr:{value:opt.id}});
      if(opt.id===this.color)o.selected=true;
    }
    this.colorEl.addEventListener('change',()=>{this.color=this.colorEl.value;this.renderList();});

    this.listEl=root.createDiv({cls:'aw-ac-list'});
  }
  setCurrent(file,items){
    this.currentFile=file;
    this.currentItems=items||[];
    if(this.scope==='current')this.renderList();
  }
  setVault(entries,loading=false){
    this.vaultEntries=entries||[];
    this.vaultLoading=loading;
    if(this.scope==='vault')this.renderList();
  }
  setActive(filePath,ref){
    const isObj=ref&&typeof ref==='object';
    const docFrom=isObj?(Number.isInteger(ref.docFrom)?ref.docFrom:null):(Number.isInteger(ref)?ref:null);
    const pos=isObj&&Number.isInteger(ref.lineIndex)&&Number.isInteger(ref.markFrom)?`${ref.lineIndex}:${ref.markFrom}`:null;
    const next=filePath!=null&&(pos!==null||docFrom!==null)?{filePath,docFrom,pos}:null;
    if((!this.active&&!next)||(this.active&&next&&this.active.filePath===next.filePath&&this.active.pos===next.pos&&this.active.docFrom===next.docFrom))return;
    this.active=next;
    this.applyActive(true);
  }
  applyActive(scroll=false){
    if(!this.listEl)return;
    let activeEl=null;
    for(const el of this.listEl.querySelectorAll('.aw-ac-item')){
      const hit=Boolean(this.active&&el.dataset.file===this.active.filePath&&(this.active.pos?el.dataset.pos===this.active.pos:Number(el.dataset.from)===this.active.docFrom));
      el.classList.toggle('is-active',hit);
      if(hit){activeEl=el;el.setAttribute('aria-current','true');}
      else el.removeAttribute('aria-current');
    }
    if(scroll&&activeEl&&!this.listEl.matches?.(':hover')&&typeof activeEl.scrollIntoView==='function')activeEl.scrollIntoView({block:'nearest'});
  }
  visibleEntries(){
    const base=this.scope==='vault'
      ?this.vaultEntries
      :this.currentItems.map(item=>({file:this.currentFile||{path:'',basename:'当前笔记'},item}));
    return {total:base.length,shown:filterAnnotationEntries(base,this.query,this.color)};
  }
  renderList(){
    if(!this.listEl)return;
    const preserveScroll=this.renderedScope===this.scope?this.listEl.scrollTop:0;
    this.renderedScope=this.scope;
    const {total,shown}=this.visibleEntries();
    if(this.countEl)this.countEl.textContent=shown.length===total?String(total):`${shown.length} / ${total}`;
    if(this.copyBtn)this.copyBtn.disabled=!shown.length;
    this.listEl.empty();

    if(!shown.length){
      const msg=this.scope==='vault'&&this.vaultLoading
        ?'正在索引笔记库标注…'
        :(this.query.trim()||this.color!=='all')
          ?'没有匹配的标注。'
          :this.scope==='vault'?'笔记库中还没有手写标注。':'当前笔记还没有手写标注。';
      this.listEl.createDiv({cls:'aw-ac-empty',text:msg});
      return;
    }

    if(this.scope==='vault'){
      const groups=new Map();
      for(const entry of shown){
        const list=groups.get(entry.file.path)||[];
        list.push(entry);
        groups.set(entry.file.path,list);
      }
      for(const [path,groupEntries] of groups){
        const group=this.listEl.createDiv({cls:'aw-ac-group'});
        const head=group.createDiv({cls:'aw-ac-group-head'});
        const nameBtn=head.createEl('button',{cls:'aw-ac-group-name',text:groupEntries[0].file.basename,attr:{type:'button',title:path}});
        nameBtn.addEventListener('click',()=>void this.owner.jumpToAnnotation(path,groupEntries[0].item));
        const folder=folderOf(path);
        if(folder)head.createSpan({cls:'aw-ac-group-folder',text:folder,attr:{title:path}});
        head.createSpan({cls:'aw-ac-group-count',text:String(groupEntries.length)});
        for(const entry of groupEntries)this.renderItem(group,entry);
      }
    }else{
      for(const entry of shown)this.renderItem(this.listEl,entry);
    }
    this.listEl.scrollTop=preserveScroll;
    this.applyActive(false);
  }
  renderItem(parent,entry){
    const {file,item}=entry;
    const card=parent.createDiv({cls:`aw-ac-item aw-annot-c-${item.color}`});
    if(item.color==='custom'&&item.custom)card.style.setProperty('--aw-annot-color',item.custom);
    card.dataset.file=file?.path||'';
    card.dataset.from=String(item.docFrom);
    card.dataset.pos=`${item.lineIndex}:${item.markFrom}`;
    card.tabIndex=0;

    const top=card.createDiv({cls:'aw-ac-item-top'});
    top.createSpan({cls:'aw-ac-dot'});
    top.createSpan({cls:'aw-ac-target',text:item.target});
    const actions=top.createDiv({cls:'aw-ac-actions'});
    const buttons=[
      {id:'edit',label:'编辑标注',icon:'pencil'},
      {id:'toggle-highlight',label:item.highlight===false?'开启目标高亮':'关闭目标高亮',icon:'highlighter'},
      {id:'copy',label:'复制标注',icon:'copy'},
      {id:'remove',label:'删除标注',icon:'trash-2'},
    ];
    for(const act of buttons){
      const b=actions.createEl('button',{cls:`aw-ac-act aw-ac-act-${act.id}`,attr:{type:'button','aria-label':act.label,title:act.label}});
      setIcon(b,act.icon);
      b.addEventListener('pointerdown',e=>e.stopPropagation());
      b.addEventListener('click',e=>{e.stopPropagation();void this.owner.handleCenterAction(act.id,{filePath:file?.path||null,item,doc:this.contentEl?.ownerDocument});});
    }

    card.createDiv({cls:'aw-ac-note',text:item.note});
    const meta=card.createDiv({cls:'aw-ac-meta'});
    const dirLabel=DIRECTIONS.find(d=>d.id===item.dir)?.label||'右下';
    meta.createSpan({cls:'aw-ac-line',text:`L${item.lineIndex+1}`});
    meta.createSpan({cls:'aw-ac-tag',text:dirLabel});
    if(item.highlight===false)meta.createSpan({cls:'aw-ac-tag',text:'无高亮'});

    card.addEventListener('click',()=>void this.owner.jumpToAnnotation(file?.path||null,item));
    card.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&e.target===card){e.preventDefault();void this.owner.jumpToAnnotation(file?.path||null,item);}
    });
  }
  async copyVisibleSummary(){
    const {shown}=this.visibleEntries();
    if(!shown.length)return;
    const title=this.scope==='vault'?'笔记库标注':(this.currentFile?.basename||'当前笔记');
    let md;
    if(this.scope==='vault'){
      const groups=new Map();
      for(const e of shown){const g=groups.get(e.file.path)||[];g.push(e);groups.set(e.file.path,g);}
      const blocks=[`## 标注汇总：${title}（共 ${shown.length} 条）`];
      for(const [path,list] of groups){
        blocks.push(`\n### ${list[0].file.basename} \`${path}\``);
        list.forEach((e,i)=>{
          const dir=DIRECTIONS.find(d=>d.id===e.item.dir)?.label||'右下';
          blocks.push(`${i+1}. **${e.item.target}**（${dir}）：${e.item.note} *(第 ${e.item.lineIndex+1} 行)*`);
        });
      }
      md=blocks.join('\n');
    }else{
      md=Format.formatAnnotationSummary(title,shown.map(e=>e.item));
    }
    await this.owner.copyText(md,`已复制 ${shown.length} 条标注汇总。`,this.contentEl?.ownerDocument);
  }
}

module.exports={CENTER_VIEW,CENTER_NAME,CENTER_ICON,VaultAnnotationIndex,AnnotationCenterView,filterAnnotationEntries};

},
"features/scroll-ruler.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,MarkdownView}=require('obsidian');
const Core=__awRequire("core.js");

// Reading progress as a fraction, or null when the note does not scroll.
function progressOf(top,height,client){
  const range=height-client;
  return range>4?Math.min(1,Math.max(0,top/range)):null;
}
function topFor(fraction,height,client){return Math.round(Math.min(1,Math.max(0,fraction))*Math.max(0,height-client));}
const clamp01=x=>Math.min(1,Math.max(0,x));

// Strips inline Markdown, wiki/Markdown links, comments and attached annotation braces so
// ruler labels match what Reading view renders, while preserving text inside inline code.
function cleanHeading(raw){
  const codes=[];
  const src=String(raw||'');
  // Preserve CommonMark inline code spans first so %%...%% inside backticks stays literal.
  let out='',i=0;
  while(i<src.length){
    let slashes=0;
    for(let k=i-1;k>=0&&src[k]==='\\';k--)slashes++;
    if(src[i]!=='`'||slashes%2===1){out+=src[i++];continue;}
    let n=0;while(i+n<src.length&&src[i+n]==='`')n++;
    let j=i+n,found=-1;
    while(j<src.length){
      if(src[j]!=='`'){j++;continue;}
      let m=0;while(j+m<src.length&&src[j+m]==='`')m++;
      if(m===n){found=j;break;}
      j+=m;
    }
    if(found>=0){
      const inner=src.slice(i+n,found);
      const code=inner.length>=2&&inner.startsWith(' ')&&inner.endsWith(' ')&&inner.trim()?inner.slice(1,-1):inner;
      out+=`\u0000${codes.push(code)-1}\u0000`;i=found+n;
    }else{out+=src.slice(i,i+n);i+=n;}
  }
  let text=out.replace(/%%[\s\S]*?%%/g,'');
  // Annotations right after ==target==: both {标注|...} and {ann ...}.
  text=text.replace(/==((?:[^=\n]|=(?!=))+)==\{[^{}\n]{1,200}\}/g,'$1');
  text=text.replace(/!?\[\[([^\]]+)\]\]/g,(_m,inner)=>{
    const clean=inner.replace(/\\\|/g,'|'),bar=clean.lastIndexOf('|');
    return bar>=0?clean.slice(bar+1):clean;
  });
  for(let prev='';prev!==text;){
    prev=text;
    text=text.replace(/!?\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*\)/g,'$1');
  }
  text=text
    .replace(/\*\*\*([^*]+)\*\*\*/g,'$1')
    .replace(/\*\*([^*]+)\*\*/g,'$1')
    .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g,'$1$2')
    .replace(/__([^_]+)__/g,'$1')
    .replace(/(^|[^\w])_([^_]+)_(?![\w])/g,'$1$2')
    .replace(/~~([^~]+)~~/g,'$1')
    .replace(/==((?:[^=\n]|=(?!=))+)==/g,'$1')
    .replace(/^#{1,6}\s+/,'')
    .replace(/\u0000(\d+)\u0000/g,(_m,i)=>codes[Number(i)]??'')
    .replace(/\s+/g,' ')
    .trim();
  return text;
}

// 2D Gaussian wave offset (px leftward) for ticks near the pointer or active drag position.
const WAVE_SIGMA=26,WAVE_AMP=7,WAVE_RADIUS=78;
function waveOffset(dy,sigma=WAVE_SIGMA,amp=WAVE_AMP){
  return Math.abs(dy)>sigma*3?0:amp*Math.exp(-(dy*dy)/(2*sigma*sigma));
}

// Semantic reading-position memory: re-anchors to the heading that was active when saved
// if content above it grew or shrank, falling back to the saved fraction.
function resolveResume(saved,headings=[],fractions=[]){
  if(!saved||!(saved.p>0&&saved.p<1))return null;
  let idx=-1;
  if(Number.isInteger(saved.line)&&saved.text)
    idx=headings.findIndex(h=>h.line===saved.line&&h.text===saved.text);
  if(idx<0&&saved.text){
    const hits=headings.map((h,i)=>h.text===saved.text?i:-1).filter(i=>i>=0);
    if(hits.length===1)idx=hits[0];
  }
  if(idx>=0&&Number.isFinite(fractions[idx]))
    return clamp01(Number.isFinite(saved.hp)?saved.p+(fractions[idx]-saved.hp):fractions[idx]);
  return clamp01(saved.p);
}
function makeMemory(progress,headings=[],fractions=[],current=-1,now=Date.now()){
  if(!Number.isFinite(progress)||progress<=0.03||progress>=0.98)return null;
  const rec={p:Math.round(progress*10000)/10000,at:now};
  if(current>=0&&headings[current]){
    rec.line=headings[current].line;rec.text=headings[current].text;
    if(Number.isFinite(fractions[current]))rec.hp=Math.round(fractions[current]*10000)/10000;
  }
  return rec;
}

// The heading being read: the last one whose tick is at or above the dot (-1 before the first).
function currentHeading(fractions,progress){
  let current=-1;
  fractions.forEach((f,i)=>{if(f<=progress+.002)current=i;});
  return current;
}
// Which headings fit beside the ruler. items are {index, level, top} (top in px down the ruler);
// labels need `gap` px between them. The heading being read always stays, then higher levels
// win a clash, then earlier headings. Returns the kept indexes in order.
function layoutHeadings(items,gap,current=-1){
  const rank=item=>[item.index===current?0:1,item.level,item.index];
  const order=[...items].sort((a,b)=>{const x=rank(a),y=rank(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];});
  const kept=[];
  for(const item of order)if(kept.every(k=>Math.abs(k.top-item.top)>=gap))kept.push(item);
  return kept.map(k=>k.index).sort((a,b)=>a-b);
}
const inside=(root,node)=>{for(let cur=node;cur;cur=cur.parentNode)if(cur===root)return true;return false;};
const reducedMotion=win=>!!win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
const HEADING_LEVELS=4,HEADING_GAP=16,MIN_MARGIN=120,LIST_WIDTH=220,GLIDE_MS=160,MEMORY_DELAY=1200;

class ScrollRuler extends Component{
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;this.entries=new Map();this.stopped=false;}
  onload(){
    for(const event of ['layout-change','active-leaf-change','file-open','resize'])this.registerEvent(this.app.workspace.on(event,()=>this.sync()));
    // Headings added, renamed or removed while typing.
    this.registerEvent(this.app.metadataCache.on('changed',file=>{for(const view of this.entries.keys())if(view.file===file)this.schedule(view);}));
    this.plugin.addCommand?.({
      id:'jump-reading-memory',
      name:'跳到上次阅读位置',
      checkCallback:checking=>{
        const view=this.app.workspace.getActiveViewOfType?.(MarkdownView),entry=view&&this.entries.get(view);
        if(!entry||!this.memoryEnabled()||entry.resumeFraction===null)return false;
        if(!checking)this.jumpTo(view,entry.resumeFraction,true);
        return true;
      }
    });
    this.app.workspace.onLayoutReady(()=>{if(!this.stopped)this.sync();});
  }
  onunload(){this.stopped=true;for(const view of [...this.entries.keys()])this.detach(view);}
  enabled(){return this.plugin.data.settings.scrollRuler!==false;}
  showHeadings(){return this.plugin.data.settings.rulerHeadings!==false;}
  headingLevels(){
    const n=this.plugin.data?.settings?.rulerHeadingLevels;
    return Core.RULER_HEADING_LEVELS.some(x=>x.id===n)?n:HEADING_LEVELS;
  }
  memoryEnabled(){return this.plugin.data.settings.rulerMemory!==false;}
  sync(){
    const views=this.enabled()?this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view).filter(v=>v instanceof MarkdownView):[];
    for(const view of [...this.entries.keys()]){
      const entry=this.entries.get(view),doc=view.contentEl?.ownerDocument,win=doc?.defaultView||window;
      if(!views.includes(view)||!view.contentEl?.isConnected||doc!==entry.el.ownerDocument||win!==entry.win)this.detach(view);
    }
    for(const view of views){if(!this.entries.has(view))this.attach(view);this.update(view);}
  }
  attach(view){
    const host=view.contentEl,doc=host.ownerDocument,owner=this.addChild(new Component());
    const el=doc.createElement('div');el.className='aw-ruler';el.setAttribute('aria-hidden','true');
    const ticksBox=doc.createElement('div');ticksBox.className='aw-ruler-ticks';
    const hmarksBox=doc.createElement('div');hmarksBox.className='aw-ruler-hmarks';
    const heads=doc.createElement('div');heads.className='aw-ruler-heads';
    const panel=doc.createElement('div');panel.className='aw-ruler-panel';
    const resume=doc.createElement('div');resume.className='aw-ruler-resume';resume.hidden=true;resume.title='上次阅读位置（点击返回）';
    const knob=doc.createElement('div');knob.className='aw-ruler-knob';
    const label=doc.createElement('span');label.className='aw-ruler-label';
    knob.appendChild(label);
    el.appendChild(ticksBox);el.appendChild(hmarksBox);el.appendChild(heads);el.appendChild(panel);el.appendChild(resume);el.appendChild(knob);
    host.appendChild(el);host.classList.add('aw-has-ruler');
    // Frames come from the ruler's own window: a popout keeps updating while the main window
    // is minimised or covered (its frames would pause).
    const win=doc.defaultView||window;
    const entry={
      owner,el,ticksBox,ticks:[],hmarksBox,hmarks:[],heads,marks:[],panel,panelItems:[],resume,knob,label,
      frame:0,glideFrame:0,memoryTimer:0,pendingMemory:null,win,
      hoverY:null,panelHover:false,dragging:false,endDrag:null,
      sectionSig:'',knownStarts:new Map(),
      filePath:undefined,savedMemory:null,resumeFraction:null,hasScrolledAway:false
    };
    this.entries.set(view,entry);
    resume.addEventListener('pointerdown',event=>{
      if(event.button!==0||entry.resumeFraction===null)return;
      event.preventDefault();event.stopPropagation();
      this.jumpTo(view,entry.resumeFraction,true);
    });
    panel.addEventListener('pointerdown',event=>event.stopPropagation());
    panel.addEventListener('pointerenter',()=>{entry.panelHover=true;});
    panel.addEventListener('pointerleave',()=>{entry.panelHover=false;});
    // scroll does not bubble; capture it from whichever scroller the current mode uses.
    owner.registerDomEvent(host,'scroll',()=>this.schedule(view),{capture:true});
    owner.registerDomEvent(host,'click',event=>{
      if(event.target?.closest?.('.heading-collapse-indicator,.collapse-indicator'))this.schedule(view);
    });
    owner.registerDomEvent(host,'wheel',event=>{if(!inside(el,event.target))this.stopGlide(entry);},{passive:true});
    owner.registerDomEvent(el,'pointerdown',event=>this.drag(view,event));
    owner.registerDomEvent(el,'pointermove',event=>{
      if(inside(panel,event.target)){if(entry.hoverY!==null){entry.hoverY=null;this.paintWave(entry);}return;}
      const rect=el.getBoundingClientRect();
      if(rect.height>0){entry.hoverY=event.clientY-rect.top;this.paintWave(entry);}
    });
    owner.registerDomEvent(el,'pointerleave',()=>{entry.hoverY=null;if(!entry.dragging)this.paintWave(entry);});
    // The ruler and its headings sit beside the scroller, not in it: pass the wheel on, except
    // when scrolling a dense outline panel that overflows its own box.
    owner.registerDomEvent(el,'wheel',event=>{
      if(inside(panel,event.target)&&panel.scrollHeight>panel.clientHeight)return;
      const s=this.scroller(view);if(!s)return;
      this.stopGlide(entry);
      event.preventDefault();s.scrollTop+=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?s.clientHeight:1);
    },{passive:false});
  }
  detach(view){
    const entry=this.entries.get(view);if(!entry)return;
    entry.endDrag?.();
    this.stopGlide(entry);
    this.flushMemory(entry);
    entry.win.cancelAnimationFrame?.(entry.frame);
    entry.el.remove();view.contentEl?.classList.remove('aw-has-ruler');
    this.removeChild(entry.owner);this.entries.delete(view);
  }
  scroller(view){
    const preview=view.getMode?.()==='preview';
    return view.contentEl.querySelector(preview?'.markdown-reading-view .markdown-preview-view':'.markdown-source-view .cm-scroller');
  }
  schedule(view){
    const entry=this.entries.get(view);
    if(entry&&!entry.frame)entry.frame=entry.win.requestAnimationFrame(()=>{entry.frame=0;this.update(view);});
  }
  syncFileMemory(view,entry){
    const nextPath=view.file?.path||null;
    if(entry.filePath===nextPath)return;
    this.flushMemory(entry);
    entry.filePath=nextPath;
    const raw=nextPath&&this.plugin.data?.reading?.[nextPath];
    entry.savedMemory=raw?{...raw}:null;
    entry.resumeFraction=null;
    entry.hasScrolledAway=false;
  }
  cancelMemory(entry){
    if(entry?.memoryTimer){entry.win.clearTimeout?.(entry.memoryTimer);entry.memoryTimer=0;}
    if(entry)entry.pendingMemory=null;
  }
  forgetPath(path){
    if(!path)return;
    for(const entry of this.entries.values()){
      const p=entry.pendingMemory?.path;
      if(p&&(p===path||p.startsWith(path+'/')))this.cancelMemory(entry);
      if(entry.filePath&&(entry.filePath===path||entry.filePath.startsWith(path+'/'))){
        entry.savedMemory=null;entry.resumeFraction=null;entry.resume.hidden=true;
      }
    }
  }
  renamePath(oldPath,newPath){
    if(!oldPath||!newPath||oldPath===newPath)return;
    const remap=p=>p===oldPath?newPath:p.startsWith(oldPath+'/')?newPath+p.slice(oldPath.length):null;
    for(const entry of this.entries.values()){
      const nextPending=entry.pendingMemory?.path?remap(entry.pendingMemory.path):null;
      if(nextPending)entry.pendingMemory.path=nextPending;
      const nextFile=entry.filePath?remap(entry.filePath):null;
      if(nextFile)entry.filePath=nextFile;
    }
  }
  queueMemory(entry,sample){
    if(!entry.filePath||!this.memoryEnabled()||typeof this.plugin.saveReading!=='function')return;
    entry.pendingMemory={path:entry.filePath,sample};
    if(typeof entry.win.setTimeout!=='function'){this.flushMemory(entry);return;}
    entry.win.clearTimeout?.(entry.memoryTimer);
    entry.memoryTimer=entry.win.setTimeout(()=>{entry.memoryTimer=0;this.flushMemory(entry);},MEMORY_DELAY);
  }
  flushAllMemory(){
    for(const entry of this.entries.values())this.flushMemory(entry);
  }
  flushMemory(entry){
    if(entry.memoryTimer){entry.win.clearTimeout?.(entry.memoryTimer);entry.memoryTimer=0;}
    const pending=entry.pendingMemory;entry.pendingMemory=null;
    if(pending&&typeof this.plugin.saveReading==='function'){
      this.plugin.saveReading(pending.path,pending.sample);
      if(pending.sample===null&&pending.path===entry.filePath){
        entry.savedMemory=null;entry.resumeFraction=null;entry.resume.hidden=true;
      }
    }
  }
  syncTicks(entry,height){
    if(!(height>0))return;
    const count=Math.max(9,Math.floor(height/8)+1);
    if(entry.ticks.length===count)return;
    for(const t of entry.ticks)t.remove();
    entry.ticks=[];
    const doc=entry.el.ownerDocument;
    for(let i=0;i<count;i++){
      const tick=doc.createElement('i');
      tick.className=i%8===0?'aw-ruler-tick is-major':'aw-ruler-tick';
      tick.style.top=`${(i/(count-1)*100).toFixed(2)}%`;
      entry.ticksBox.appendChild(tick);entry.ticks.push(tick);
    }
    entry.el.classList.toggle('has-ticks',true);
  }
  paintWave(entry,progress=entry.lastProgress){
    if(!entry.ticks.length&&!entry.hmarks.length)return;
    const height=entry.el.getBoundingClientRect().height;
    const rtl=entry.el.ownerDocument?.body?.classList?.contains?.('mod-rtl');
    const dir=rtl?1:-1;
    const center=reducedMotion(entry.win)?null:entry.dragging&&Number.isFinite(progress)?progress*height:entry.hoverY;
    const count=entry.ticks.length;
    for(let i=0;i<count;i++){
      const tick=entry.ticks[i],y=count>1?i/(count-1)*height:0;
      const off=center===null||!(height>0)?0:waveOffset(y-center);
      tick.style.transform=off>=0.25?`translateX(${(dir*off).toFixed(1)}px)`:'';
      tick.classList.toggle('is-near',off>=1.5);
    }
    for(const hm of entry.hmarks){
      const f=Number(hm.dataset.fraction);
      const off=center===null||!(height>0)||!Number.isFinite(f)?0:waveOffset(f*height-center);
      hm.style.transform=off>=0.25?`translateX(${(dir*off).toFixed(1)}px)`:'';
    }
  }
  update(view){
    const entry=this.entries.get(view),s=entry&&this.scroller(view);
    if(!entry)return;
    this.syncFileMemory(view,entry);
    const progress=s?progressOf(s.scrollTop,s.scrollHeight,s.clientHeight):null;
    entry.lastProgress=progress;
    entry.el.classList.toggle('is-idle',progress===null);
    if(progress===null){entry.resumeFraction=null;entry.resume.hidden=true;return;}
    entry.knob.style.top=`${(progress*100).toFixed(2)}%`;entry.label.textContent=progress.toFixed(2);
    const height=entry.el.getBoundingClientRect().height;
    this.syncTicks(entry,height);
    const {headings,fractions,current}=this.updateHeadings(view,entry,s,progress,height);
    this.paintWave(entry,progress);
    const resume=this.memoryEnabled()?resolveResume(entry.savedMemory,headings,fractions):null;
    entry.resumeFraction=resume;
    if(resume!==null){
      entry.resume.hidden=false;
      entry.resume.style.top=`${(resume*100).toFixed(2)}%`;
    }else entry.resume.hidden=true;
    if(progress>0.03&&progress<0.98)entry.hasScrolledAway=true;
    const atTopWithSaved=entry.savedMemory!==null&&!entry.hasScrolledAway&&progress<=0.03;
    if(!entry.glideFrame&&!atTopWithSaved&&(entry.savedMemory===null||Math.abs(progress-(resume??-1))>0.01))
      this.queueMemory(entry,makeMemory(progress,headings,fractions,current));
  }
  // Headings up to the configured max level with their cleaned display text and 0-based source lines.
  headings(view){
    const maxLevel=this.headingLevels();
    const list=view.file&&this.app.metadataCache.getFileCache(view.file)?.headings||[];
    return list.map(h=>({text:cleanHeading(h.heading),level:h.level,line:h.position?.start?.line}))
      .filter(h=>h.level<=maxLevel&&h.text&&Number.isInteger(h.line));
  }
  // Where each heading's top sits in the scroller's content, as a fraction of its whole height.
  fractions(view,s,headings){
    const entry=this.entries.get(view);
    const height=s.scrollHeight,top=s.getBoundingClientRect().top-s.scrollTop;
    const cm=view.getMode?.()==='preview'?null:view.editor?.cm;
    if(height>0&&cm?.lineBlockAt&&cm.state?.doc&&Number.isFinite(cm.documentTop)){
      const lines=cm.state.doc.lines,base=cm.documentTop-top;
      return headings.map(h=>clamp01((base+cm.lineBlockAt(cm.state.doc.line(Math.min(h.line+1,lines)).from).top)/height));
    }
    const renderer=view.previewMode?.renderer,sections=renderer?.sections;
    const ui=x=>x===renderer?.header||x===renderer?.footer;
    const text=Array.isArray(sections)?sections.map((x,i)=>i).filter(i=>!ui(sections[i])):[];
    if(height>0&&text.length&&sections.every(x=>Number.isFinite(x?.height))&&text.every(i=>Number.isInteger(sections[i].start?.line)&&Number.isInteger(sections[i].end?.line))){
      const isHidden=x=>x?.shown===false;
      let sumH=0,cntH=0,hiddenMask='';
      for(const i of text){
        const x=sections[i];
        if(isHidden(x))hiddenMask+='0';
        else{hiddenMask+='1';if(x.height>0){sumH+=x.height;cntH++;}}
      }
      const avgH=cntH>0?sumH/cntH:0;
      const estH=x=>isHidden(x)?0:(x.height>0?x.height:((x.computed===false||!x.el?.isConnected)&&avgH>0?avgH:0));
      const sig=`${view.file?.path||''}:${s.clientWidth||0}:${Math.round(height)}:${sections.length}:${hiddenMask}:${headings.map(h=>`${h.line}:${h.level}`).join(',')}`;
      if(entry&&entry.sectionSig!==sig){entry.sectionSig=sig;entry.knownStarts.clear();}
      const known=entry?entry.knownStarts:new Map();
      sections.forEach((x,idx)=>{
        if(!isHidden(x)&&x.el?.isConnected&&x.el.offsetParent)known.set(idx,x.el.getBoundingClientRect().top-top);
      });
      // Next known anchor ahead of each index prevents off-screen height estimates from overshooting.
      const nextAnchor=Array(sections.length).fill(Infinity);
      let bound=Infinity;
      for(let idx=sections.length-1;idx>=0;idx--){
        if(known.has(idx))bound=known.get(idx);
        nextAnchor[idx]=bound;
      }
      const sizer=s.querySelector('.markdown-preview-sizer');
      let y=sizer?sizer.getBoundingClientRect().top-top:0;
      const starts=sections.map((x,idx)=>{
        if(known.has(idx))y=known.get(idx);
        else if(y>nextAnchor[idx])y=nextAnchor[idx];
        const at=y;y+=estH(x);return at;
      });
      let j=0;const last=sections[text.at(-1)].end.line;
      return headings.map(h=>{
        while(j<text.length-1&&sections[text[j]].end.line<h.line)j++;
        const x=sections[text[j]],insideSec=x.start.line<=h.line&&h.line<=x.end.line;
        return clamp01(insideSec?starts[text[j]]/height:h.line/Math.max(1,last+1));
      });
    }
    const lines=Math.max(1,view.editor?.lineCount?.()||String(view.data||'').split('\n').length);
    return headings.map(h=>clamp01(h.line/lines));
  }
  // Room between the text column and the ruler, in px.
  margin(entry,s){
    const column=s.querySelector('.cm-sizer, .markdown-preview-sizer');
    if(!column)return 0;
    const cs=entry.el.ownerDocument.defaultView?.getComputedStyle?.(column);
    if(entry.el.ownerDocument?.body?.classList?.contains?.('mod-rtl')){
      const pad=parseFloat(cs?.paddingLeft)||0;
      return (column.getBoundingClientRect().left+pad)-entry.el.getBoundingClientRect().right;
    }
    const pad=parseFloat(cs?.paddingRight)||0;
    return entry.el.getBoundingClientRect().left-(column.getBoundingClientRect().right-pad);
  }
  updateHeadings(view,entry,s,progress,height=entry.el.getBoundingClientRect().height){
    const show=this.showHeadings();
    const headings=(show||this.memoryEnabled())?this.headings(view):[];
    if(!headings.length){this.clearHeadings(entry);return {headings:[],fractions:[],current:-1};}
    const fractions=this.fractions(view,s,headings);
    const current=currentHeading(fractions,progress);
    if(!show){this.clearHeadings(entry);return {headings,fractions,current};}
    const margin=this.margin(entry,s),compact=margin<MIN_MARGIN;
    entry.el.classList.toggle('is-compact',compact);
    entry.heads.style.setProperty('--aw-heads-width',`${Math.round(compact?LIST_WIDTH:Math.min(LIST_WIDTH,margin-24))}px`);
    const hostW=view.contentEl?.clientWidth||0;
    if(hostW>0)entry.el.style.setProperty('--aw-panel-max',`${Math.max(120,Math.min(244,hostW-48))}px`);
    const doc=entry.el.ownerDocument;
    // Independent heading ticks stay visible on the rail even when narrow margins collapse text labels.
    entry.el.classList.toggle('has-headings',true);
    headings.forEach((h,i)=>{
      let hm=entry.hmarks[i];
      if(!hm){
        hm=doc.createElement('i');
        hm.addEventListener('pointerdown',event=>{
          if(event.button!==0)return;
          event.preventDefault();event.stopPropagation();this.jumpTo(view,Number(hm.dataset.fraction),true);
        });
        entry.hmarksBox.appendChild(hm);entry.hmarks.push(hm);
      }
      hm.className=`aw-ruler-hmark is-level-${h.level}${i===current?' is-current':i<current?' is-passed':''}`;
      hm.dataset.line=String(h.line);hm.dataset.fraction=String(fractions[i]);hm.title=h.text;
      hm.style.top=`${(fractions[i]*100).toFixed(2)}%`;
    });
    for(const extra of entry.hmarks.splice(headings.length))extra.remove();
    const kept=layoutHeadings(headings.map((h,i)=>({index:i,level:h.level,top:fractions[i]*height})),HEADING_GAP,current);
    const dense=kept.length<headings.length;
    entry.el.classList.toggle('is-dense',dense);
    let near=false;
    kept.forEach((i,n)=>{
      const h=headings[i];
      let mark=entry.marks[n];
      if(!mark){
        mark=doc.createElement('div');
        const text=doc.createElement('span');text.className='aw-ruler-head-text';mark.appendChild(text);
        mark.addEventListener('pointerdown',event=>{
          if(event.button!==0)return;
          event.preventDefault();event.stopPropagation();this.jumpTo(view,Number(mark.dataset.fraction),true);
        });
        entry.heads.appendChild(mark);entry.marks.push(mark);
      }
      mark.className=`aw-ruler-head is-level-${h.level}${i===current?' is-current':''}`;
      mark.dataset.line=String(h.line);mark.dataset.fraction=String(fractions[i]);mark.title=h.text;mark.firstChild.textContent=h.text;
      mark.style.top=`${(fractions[i]*100).toFixed(2)}%`;
      if(Math.abs(fractions[i]-progress)*height<12)near=true;
    });
    for(const extra of entry.marks.splice(kept.length))extra.remove();
    // Dense notes expose all headings in a scrollable popover on hover so clashing subsections stay reachable.
    if(dense){
      const minLevel=Math.min(...headings.map(h=>h.level));
      headings.forEach((h,i)=>{
        let item=entry.panelItems[i];
        if(!item){
          item=doc.createElement('div');
          item.addEventListener('pointerdown',event=>{
            if(event.button!==0)return;
            event.preventDefault();event.stopPropagation();this.jumpTo(view,Number(item.dataset.fraction),true);
          });
          entry.panel.appendChild(item);entry.panelItems.push(item);
        }
        const wasCurrent=item.className.includes('is-current');
        item.className=`aw-ruler-item is-level-${h.level}${i===current?' is-current':''}`;
        item.style.setProperty('--aw-head-indent',String(h.level-minLevel));
        item.dataset.line=String(h.line);item.dataset.fraction=String(fractions[i]);
        item.title=h.text;item.textContent=h.text;
        if(i===current&&!wasCurrent&&!entry.glideFrame&&!entry.panelHover)item.scrollIntoView?.({block:'nearest'});
      });
      for(const extra of entry.panelItems.splice(headings.length))extra.remove();
    }else for(const extra of entry.panelItems.splice(0))extra.remove();
    // On a heading the dot's number would sit on the heading's name: the name says more.
    entry.el.classList.toggle('is-on-heading',near);
    return {headings,fractions,current};
  }
  clearHeadings(entry){
    for(const hm of entry.hmarks)hm.remove();
    for(const mark of entry.marks)mark.remove();
    for(const item of entry.panelItems)item.remove();
    entry.hmarks=[];entry.marks=[];entry.panelItems=[];
    entry.el.classList.toggle('has-headings',false);
    entry.el.classList.toggle('is-on-heading',false);
    entry.el.classList.toggle('is-compact',false);
    entry.el.classList.toggle('is-dense',false);
  }
  stopGlide(entry){
    if(entry?.glideFrame){entry.win.cancelAnimationFrame?.(entry.glideFrame);entry.glideFrame=0;}
  }
  jumpTo(view,fraction,smooth=false){
    const s=this.scroller(view),entry=this.entries.get(view);
    if(!s||!Number.isFinite(fraction))return;
    this.stopGlide(entry);
    this.cancelMemory(entry);
    const target=topFor(fraction,s.scrollHeight,s.clientHeight);
    if(!smooth||!entry||typeof entry.win?.requestAnimationFrame!=='function'||reducedMotion(entry.win)||Math.abs(target-s.scrollTop)<=2){
      s.scrollTop=target;return;
    }
    const start=s.scrollTop,nowFn=()=>entry.win.performance?.now?.()??Date.now(),t0=nowFn();
    const step=()=>{
      const elapsed=nowFn()-t0,t=Math.min(1,Math.max(0,elapsed/GLIDE_MS));
      const eased=1-(1-t)**3;
      const latestTarget=topFor(fraction,s.scrollHeight,s.clientHeight);
      s.scrollTop=t>=1?latestTarget:Math.round(start+(latestTarget-start)*eased);
      if(t<1)entry.glideFrame=entry.win.requestAnimationFrame(step);
      else{entry.glideFrame=0;this.schedule(view);}
    };
    entry.glideFrame=entry.win.requestAnimationFrame(step);
  }
  drag(view,event){
    const entry=this.entries.get(view),s=this.scroller(view);
    if(!entry||!s||event.button!==0)return;
    event.preventDefault();
    entry.endDrag?.();
    this.stopGlide(entry);
    const pid=event.pointerId;
    if(pid!=null)try{entry.el.setPointerCapture?.(pid);}catch{}
    const doc=entry.el.ownerDocument,jump=e=>{
      const rect=entry.el.getBoundingClientRect();
      if(!(rect.height>0))return;
      const f=clamp01((e.clientY-rect.top)/rect.height);
      s.scrollTop=topFor(f,s.scrollHeight,s.clientHeight);
      entry.hoverY=e.clientY-rect.top;
      this.paintWave(entry,f);
    };
    entry.dragging=true;entry.el.classList.add('is-dragging');jump(event);
    const up=()=>{
      if(pid!=null)try{entry.el.releasePointerCapture?.(pid);}catch{}
      doc.removeEventListener?.('pointermove',jump);
      doc.removeEventListener?.('pointerup',up);
      doc.removeEventListener?.('pointercancel',up);
      entry.win.removeEventListener?.('blur',up);
      entry.dragging=false;entry.endDrag=null;
      entry.el.classList.remove('is-dragging');
      this.paintWave(entry);
    };
    entry.endDrag=up;
    doc.addEventListener('pointermove',jump);
    doc.addEventListener('pointerup',up);
    doc.addEventListener('pointercancel',up);
    entry.win.addEventListener?.('blur',up);
  }
  displaySettings(container,Setting){
    new Setting(container).setName('滚动刻度尺')
      .addToggle(t=>t.setValue(this.plugin.data.settings.scrollRuler!==false).onChange(v=>{this.plugin.data.settings.scrollRuler=v;this.sync();this.plugin.changed();}));
    new Setting(container).setName('刻度尺旁显示标题')
      .addToggle(t=>t.setValue(this.showHeadings()).onChange(v=>{this.plugin.data.settings.rulerHeadings=v;this.sync();this.plugin.changed();}));
    new Setting(container).setName('刻度尺标题层级')
      .addDropdown(d=>{
        for(const opt of Core.RULER_HEADING_LEVELS)d.addOption(String(opt.id),opt.label);
        d.setValue(String(this.headingLevels())).onChange(v=>{this.plugin.data.settings.rulerHeadingLevels=Number(v);this.sync();this.plugin.changed();});
      });
    new Setting(container).setName('记住上次阅读位置')
      .addToggle(t=>t.setValue(this.memoryEnabled()).onChange(v=>{this.plugin.data.settings.rulerMemory=v;this.sync();this.plugin.changed();}));
  }
}
module.exports={ScrollRuler,progressOf,topFor,cleanHeading,waveOffset,resolveResume,makeMemory,currentHeading,layoutHeadings};

},
"features/decor.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,TFile}=require('obsidian');
const IMAGE=/^(png|jpe?g|gif|webp|avif|svg)$/i;

// An optional decoration image from the vault, floating in the window's lower-right corner
// (it never takes clicks and is not printed).
class Decor extends Component{
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;this.el=null;this.stopped=false;}
  onload(){
    this.app.workspace.onLayoutReady(()=>{if(!this.stopped)this.refresh();});
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{
      if(oldPath!==this.plugin.data.settings.decorImage)return;
      this.plugin.data.settings.decorImage=file.path;this.plugin.changed();this.refresh();
    }));
    this.registerEvent(this.app.vault.on('create',file=>{if(file.path===this.plugin.data.settings.decorImage)this.refresh();}));
    this.registerEvent(this.app.vault.on('modify',file=>{if(file.path===this.plugin.data.settings.decorImage)this.refresh();}));
    this.registerEvent(this.app.vault.on('delete',file=>{if(file.path===this.plugin.data.settings.decorImage)this.refresh(file);}));
  }
  onunload(){this.stopped=true;this.el?.remove();this.el=null;}
  file(){
    const file=this.app.vault.getAbstractFileByPath(this.plugin.data.settings.decorImage||'');
    return file instanceof TFile&&IMAGE.test(file.extension)?file:null;
  }
  refresh(deleted=null){
    const file=this.file(),host=this.app.workspace.containerEl;
    if(!file||file===deleted||!host){this.el?.remove();this.el=null;return;}
    if(!this.el){
      this.el=host.ownerDocument.createElement('img');
      this.el.className='aw-decor';this.el.alt='';this.el.setAttribute('aria-hidden','true');
      this.el.addEventListener?.('error',()=>{if(this.el)this.el.hidden=true;});
      this.el.addEventListener?.('load',()=>{if(this.el)this.el.hidden=false;});
    }
    if(this.el.parentNode!==host)host.appendChild(this.el);
    const src=this.app.vault.getResourcePath(file);
    if(this.el.getAttribute('src')!==src){this.el.hidden=false;this.el.setAttribute('src',src);}
  }
  displaySettings(container,Setting){
    new Setting(container).setName('角落装饰图').setDesc('在窗口右下角显示一张笔记库内的图片，例如 assets/mascot.png；留空则不显示。不响应点击，不打印。')
      .addText(t=>t.setPlaceholder('assets/mascot.png').setValue(this.plugin.data.settings.decorImage||'').onChange(v=>{
        this.plugin.data.settings.decorImage=v.trim().replace(/^\/+/,'');this.refresh();this.plugin.library?.changed?.();this.plugin.changed();
      }));
  }
}
module.exports={Decor};

},
"features/window-glass.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,Platform}=require('obsidian');
const Core=__awRequire("core.js");

// Whole-window surface manager:
// - When Obsidian's macOS native translucency (body.is-translucent) is active, syncs Electron's
//   nativeTheme.themeSource with Obsidian's light/dark setting so vibrancy never mismatches.
// - When native translucency is off, switches on the warm-paper whole-window sheet (body.aw-glass).
class WindowGlass extends Component{
  constructor(plugin){super();this.plugin=plugin;this.nativeTheme=null;this.previousSource=undefined;this.lastSource=undefined;}
  onload(){
    if(!Platform?.isDesktopApp||!Platform?.isMacOS)return;
    try{
      const remote=require('@electron/remote');
      if(!remote?.nativeTheme)return;
      this.nativeTheme=remote.nativeTheme;
      this.previousSource=this.nativeTheme.themeSource;
      if(typeof this.plugin.app?.vault?.on==='function'){
        this.registerEvent(this.plugin.app.vault.on('config-changed',key=>{if(key==='theme')this.syncNativeTheme();}));
      }
      this.syncNativeTheme();
    }catch{this.nativeTheme=null;}
  }
  onunload(){
    if(this.nativeTheme&&this.lastSource!==undefined&&this.nativeTheme.themeSource===this.lastSource){
      try{this.nativeTheme.themeSource=this.previousSource;}catch{}
    }
    this.nativeTheme=null;
  }
  syncNativeTheme(){
    if(!this.nativeTheme)return;
    const enabled=!!this.plugin.data?.settings?.glass;
    const theme=typeof this.plugin.app?.vault?.getConfig==='function'?this.plugin.app.vault.getConfig('theme'):null;
    const next=!enabled?'system':theme==='obsidian'?'dark':theme==='moonstone'?'light':'system';
    try{
      if(this.nativeTheme.themeSource!==next)this.nativeTheme.themeSource=next;
      this.lastSource=next;
    }catch{}
  }
  classes(){
    const {glass,glassFog}=this.plugin.data.settings;
    return glass?['aw-glass','aw-glass-fog-'+(Core.GLASS_FOGS.some(f=>f.id===glassFog)?glassFog:'normal')]:[];
  }
  displaySettings(container,Setting){
    const s=this.plugin.data.settings,apply=()=>{this.syncNativeTheme();this.plugin.applyAppearanceEverywhere();this.plugin.changed();};
    new Setting(container).setName('类纸底色与半透明玻璃')
      .addToggle(t=>t.setValue(!!s.glass).onChange(v=>{s.glass=v;apply();}));
    new Setting(container).setName('纹理与玻璃雾度')
      .addDropdown(d=>{
        for(const f of Core.GLASS_FOGS)d.addOption(f.id,f.label);
        d.setValue(s.glassFog||'normal').onChange(v=>{s.glassFog=v;apply();});
      });
  }
}
module.exports={WindowGlass};

},
"features/library.js":(module,exports,__awRequire)=>{
'use strict';
const {Component,ItemView,Menu,Modal,Notice,Setting,TFile,MarkdownView,setIcon}=require('obsidian');
const L=__awRequire("features/library-data.js");
const VIEW='aw-library',NAME='素材库',ICON='images';
// Cards are added a page at a time as the grid scrolls; GAP matches the CSS gap.
const PAGE=60,GAP=12,SAMPLE=24;
// Top-level folders take turns with the theme's tones, as in the reference.
const TONES=['tone-accent','tone-amber','tone-2','tone-3','tone-4','tone-1','tone-5'];
const FILTER={scope:{kind:'all',value:''},text:'',type:'all',shape:'all',color:'all',rating:'all',sort:'new',size:'m'};
const pick=(list,id,fallback)=>list.some(x=>x.id===id)?id:fallback;
const basename=path=>path.split('/').pop().replace(/\.md$/i,'');
const MIME_EXT={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/avif':'avif','image/bmp':'bmp','image/svg+xml':'svg'};

// A saved filter (leaf state) back into a safe one.
function cleanFilter(raw){
  const f={...FILTER,scope:{...FILTER.scope}};
  if(!raw||typeof raw!=='object')return f;
  const kind=raw.scope?.kind;
  if(['all','unused','rated','folder','tag'].includes(kind)){
    const rawVal=typeof raw.scope.value==='string'?raw.scope.value:'';
    const value=kind==='folder'?L.cleanFolder(rawVal):rawVal;
    f.scope=kind==='folder'&&rawVal&&!value?{...FILTER.scope}:{kind,value};
  }
  f.type=pick(L.TYPES,raw.type,'all');f.shape=pick(L.SHAPES,raw.shape,'all');
  f.color=pick(L.COLORS,raw.color,'all');f.rating=pick(L.RATINGS,raw.rating,'all');
  f.sort=pick(L.SORTS,raw.sort,'new');f.size=pick(L.SIZES,raw.size,'m');
  return f;
}

// Downsample an already-decoded <img> onto a 24×24 canvas and extract its dominant colour families & HEX swatches.
function sampleImageColors(img,doc){
  if(!img||!(img.naturalWidth>0&&img.naturalHeight>0)||!doc?.createElement)return null;
  try{
    const canvas=doc.createElement('canvas');
    if(!canvas?.getContext)return null;
    canvas.width=SAMPLE;canvas.height=SAMPLE;
    const g=canvas.getContext('2d',{willReadFrequently:true})||canvas.getContext('2d');
    if(!g)return null;
    g.clearRect(0,0,SAMPLE,SAMPLE);
    g.drawImage(img,0,0,SAMPLE,SAMPLE);
    return L.analyzePixels(g.getImageData(0,0,SAMPLE,SAMPLE).data);
  }catch{return null;}
}

function extractImageFiles(list){
  const out=[];
  for(const item of list||[]){
    if(!item)continue;
    const file=typeof item.getAsFile==='function'?item.getAsFile():item;
    if(!file)continue;
    const ext=(file.name||'').includes('.')?file.name.split('.').pop().toLowerCase():'';
    const mimeExt=MIME_EXT[String(file.type||'').toLowerCase()]||'';
    if(L.isImage(ext)||Boolean(mimeExt))out.push(file);
  }
  return out;
}

function migratePathMap(map,oldPath,newPath){
  for(const key of [...map.keys()]){
    const next=key===oldPath?newPath:key.startsWith(oldPath+'/')?newPath+key.slice(oldPath.length):null;
    if(next&&next!==key){map.set(next,map.get(key));map.delete(key);}
  }
}
function deletePathMap(map,path){
  for(const key of [...map.keys()])if(key===path||key.startsWith(path+'/'))map.delete(key);
}
function deletePathSet(set,path){
  for(const key of [...set])if(key===path||key.startsWith(path+'/'))set.delete(key);
}

// The index every library view reads: the vault's images with their ratings, tags, pixel sizes,
// dominant colours and the notes that embed or link them.
class Library extends Component{
  constructor(plugin){
    super();this.plugin=plugin;this.app=plugin.app;
    this.cache=null;this.links=null;this.dims=new Map();this.palettes=new Map();
    this.failed=new Set();this.queue=[];this.probing=new Set();this.active=0;this.timer=0;this.stopped=false;
    this.lastMarkdownLeaf=null;
  }
  onload(){
    this.plugin.registerView(VIEW,leaf=>new LibraryView(leaf,this));
    this.plugin.addRibbonIcon(ICON,'打开'+NAME,()=>void this.open());
    this.plugin.addCommand({id:'open-library',name:'打开'+NAME,callback:()=>void this.open()});
    const vault=this.app.vault,ws=this.app.workspace;
    if(typeof ws?.on==='function'){
      this.registerEvent(ws.on('active-leaf-change',leaf=>{
        if(MarkdownView&&leaf?.view instanceof MarkdownView)this.lastMarkdownLeaf=leaf;
      }));
    }
    // Notes come and go all the time; only pictures and folders change the library.
    const counts=(file,path=file.path)=>!(file instanceof TFile)||L.isImage(path.split('.').pop());
    this.registerEvent(vault.on('create',file=>{
      this.failed.delete(file.path);
      deletePathMap(this.dims,file.path);
      deletePathMap(this.palettes,file.path);
      if(counts(file))this.changed();
    }));
    this.registerEvent(vault.on('rename',(file,oldPath)=>{
      deletePathSet(this.failed,oldPath);
      deletePathSet(this.failed,file.path);
      if(file instanceof TFile&&!L.isImage(file.extension||file.path.split('.').pop())){
        deletePathMap(this.dims,oldPath);
        deletePathMap(this.palettes,oldPath);
      }else{
        migratePathMap(this.dims,oldPath,file.path);
        migratePathMap(this.palettes,oldPath,file.path);
      }
      if(counts(file)||counts(file,oldPath))this.changed();
    }));
    this.registerEvent(vault.on('modify',file=>{
      if(!counts(file))return;
      this.failed.delete(file.path);
      this.dims.delete(file.path);
      this.palettes.delete(file.path);
      this.changed();
    }));
    this.registerEvent(vault.on('delete',file=>{
      const lib=this.plugin.data?.library;
      if(lib&&[lib.ratings,lib.tags].some(t=>Object.keys(t).some(p=>p===file.path||p.startsWith(file.path+'/')))){L.forgetInLibrary(lib,file.path);this.plugin.changed();}
      deletePathSet(this.failed,file.path);
      deletePathMap(this.dims,file.path);
      deletePathMap(this.palettes,file.path);
      this.changed();
    }));
    // Links settle after the vault index; "resolved" comes again after edits.
    this.registerEvent(this.app.metadataCache.on('resolved',()=>{this.links=null;this.changed();}));
  }
  onunload(){this.stopped=true;window.clearTimeout(this.timer);this.timer=0;this.queue=[];}
  views(){return this.app.workspace.getLeavesOfType(VIEW).map(l=>l.view).filter(v=>v instanceof LibraryView);}
  changed(){
    this.cache=null;
    if(this.timer||!this.views().length)return;
    this.timer=window.setTimeout(()=>{this.timer=0;for(const v of this.views())v.refreshWhenShown();},300);
  }
  refreshNow(){window.clearTimeout(this.timer);this.timer=0;this.cache=null;for(const v of this.views())v.refresh();}
  items(){
    if(!this.cache){
      this.links??=L.references(this.app.metadataCache.resolvedLinks);
      // The corner picture counts as used too.
      const used=new Set(this.links.used),decor=this.plugin.data.settings.decorImage;
      if(decor)used.add(decor);
      this.cache=L.makeItems(this.app.vault.getFiles(),{lib:this.plugin.data.library,used,dims:this.dims,palettes:this.palettes});
    }
    return this.cache;
  }
  refsOf(path){this.items();return this.links.refs.get(path)||[];}
  file(path){const f=this.app.vault.getAbstractFileByPath(path);return f instanceof TFile?f:null;}
  // A picture's pixel size, learnt when its thumbnail (or a probe) loads.
  setDims(path,w,h){
    const old=this.dims.get(path);
    if(!(w>0&&h>0)||(old&&old.w===w&&old.h===h))return;
    this.dims.set(path,{w,h});
    const item=this.cache?.find(i=>i.path===path);
    if(item){item.w=w;item.h=h;}
    if(this.views().some(v=>v.filter.shape!=='all'))this.changed();
  }
  setPalette(path,info){
    if(!info)return;
    const colors=Array.isArray(info.colors)?info.colors:[];
    const palette=Array.isArray(info.palette)?info.palette:[];
    const clean={colors,palette};
    const prev=this.palettes.get(path);
    if(prev&&prev.palette.join()===palette.join()&&prev.colors.join()===colors.join())return;
    this.palettes.set(path,clean);
    const item=this.cache?.find(i=>i.path===path);
    if(item){item.colors=colors;item.palette=palette;}
    if(this.views().some(v=>v.filter.color!=='all'))this.changed();
  }
  // Load pictures whose sizes or colours are still unknown when filtering by shape or colour, four at a time.
  probe(items,doc,{needColor=false}={}){
    for(const item of items){
      const missing=!item.w||(needColor&&!this.palettes.has(item.path));
      if(missing&&!this.probing.has(item.path)&&!this.failed.has(item.path)){
        this.probing.add(item.path);this.queue.push(item.path);
      }
    }
    const win=doc?.defaultView||window;
    while(this.active<4&&this.queue.length){
      const path=this.queue.shift(),file=this.file(path),mtime=file?.stat?.mtime;
      if(!file){this.probing.delete(path);continue;}
      this.active++;
      const img=new win.Image();
      img.crossOrigin='anonymous';
      const done=()=>{
        this.active--;this.probing.delete(path);img.onload=img.onerror=null;
        if(this.stopped)return;
        if(this.file(path)!==file||file.stat?.mtime!==mtime){this.probe([],doc,{needColor});return;}
        if(img.naturalWidth>0&&img.naturalHeight>0){
          this.setDims(path,img.naturalWidth,img.naturalHeight);
          const pal=sampleImageColors(img,doc);
          this.setPalette(path,pal||{colors:[],palette:[]});
        }else{
          this.failed.add(path);
          this.changed();
        }
        this.probe([],doc,{needColor});
      };
      img.onload=done;img.onerror=done;img.src=this.app.vault.getResourcePath(file);
    }
  }
  isImageFile(file){return Boolean(file&&L.isImage(file.extension||file.path?.split('.').pop()));}
  setRating(path,n){const f=this.file(path);if(!this.isImageFile(f))return false;L.setRating(this.plugin.data.library,path,n);this.plugin.changed();this.refreshNow();return true;}
  setTags(path,tags){const f=this.file(path);if(!this.isImageFile(f))return false;L.setTags(this.plugin.data.library,path,tags);this.plugin.changed();this.refreshNow();return true;}
  editableMarkdownLeaf(){
    const leaves=this.app.workspace.getLeavesOfType?.('markdown');
    const alive=leaf=>!Array.isArray(leaves)||leaves.includes(leaf);
    const ok=leaf=>Boolean(leaf?.view&&MarkdownView&&leaf.view instanceof MarkdownView&&leaf.view.getMode?.()!=='preview'&&alive(leaf));
    if(ok(this.lastMarkdownLeaf))return this.lastMarkdownLeaf;
    const recent=this.app.workspace.getMostRecentLeaf?.();
    if(ok(recent))return recent;
    return leaves?.find(ok)??null;
  }
  async ingest(files,{folder='',doc=null}={}){
    const valid=extractImageFiles(files);
    if(!valid.length)return [];
    const vault=this.app.vault,saved=[],dir=L.cleanFolder(folder);
    try{
      if(dir&&!vault.getAbstractFileByPath(dir)&&typeof vault.createFolder==='function'){
        try{await vault.createFolder(dir);}catch{}
      }
      const sourcePath=this.editableMarkdownLeaf()?.view?.file?.path||'';
      for(const raw of valid){
        const fallbackExt=MIME_EXT[String(raw.type||'').toLowerCase()]||'png';
        const clean=L.sanitizeImageName(raw.name,fallbackExt);
        let targetPath;
        if(dir||typeof this.app.fileManager?.getAvailablePathForAttachment!=='function'){
          targetPath=L.uniqueVaultPath(dir,clean.name,p=>Boolean(vault.getAbstractFileByPath(p)));
        }else{
          targetPath=await this.app.fileManager.getAvailablePathForAttachment(clean.name,sourcePath);
        }
        const bytes=await raw.arrayBuffer();
        await vault.createBinary(targetPath,bytes);
        saved.push(targetPath);
      }
      this.refreshNow();
      if(saved.length&&doc){
        const where=dir?`「${dir}」`:'附件目录';
        new Notice(saved.length===1?`已导入图片：${saved[0]}`:`已导入 ${saved.length} 张图片到${where}。`);
      }
      return saved;
    }catch(error){
      if(saved.length)this.refreshNow();
      new Notice(error?.message||'导入图片失败，请检查磁盘空间或权限。');
      return saved;
    }
  }
  async open(){
    try{
      const ws=this.app.workspace;
      let leaf=ws.getLeavesOfType(VIEW)[0];
      if(!leaf){leaf=ws.getRightLeaf(false);if(!leaf)return;await leaf.setViewState({type:VIEW,active:true});}
      await ws.revealLeaf(leaf);
    }catch(error){new Notice('素材库打开失败，请尝试重新启用插件。');console.error(error);}
  }
}

class LibraryView extends ItemView{
  constructor(leaf,library){
    super(leaf);this.library=library;this.plugin=library.plugin;
    this.filter=cleanFilter(null);this.shuffleSeed=0;this.internalDrag=false;
    this.typingTimer=0;this.relayoutTimer=0;
    this.expanded=new Set();this.list=[];this.listKey='';this.shown=0;this.cards=new Map();this.cols=[];
  }
  getViewType(){return VIEW;}
  getDisplayText(){return NAME;}
  getIcon(){return ICON;}
  // The filter is kept with the pane, so it survives a restart.
  getState(){return {...super.getState?.(),filter:this.filter};}
  async setState(state,result){
    if(state?.filter){
      this.filter=cleanFilter(state.filter);
      if(this.filter.scope.kind==='folder'&&this.filter.scope.value)this.expandAncestors(this.filter.scope.value);
      this.syncControls();this.refresh(true);
    }
    await super.setState?.(state,result);
  }
  expandAncestors(folderPath){
    const parts=String(folderPath||'').split('/').filter(Boolean);
    for(let i=1;i<parts.length;i++)this.expanded.add(parts.slice(0,i).join('/'));
  }
  async onOpen(){
    const root=this.contentEl,doc=root.ownerDocument;root.empty();root.addClass('aw-lib');root.tabIndex=-1;
    const head=root.createDiv({cls:'aw-lib-head'});
    const title=head.createDiv({cls:'aw-lib-title'});
    setIcon(title.createSpan({cls:'aw-lib-title-icon'}),ICON);title.createSpan({cls:'aw-lib-title-text',text:NAME});
    this.countEl=title.createSpan({cls:'aw-lib-count'});
    const tools=title.createDiv({cls:'aw-lib-tools'});
    const upload=root.createEl('input',{attr:{type:'file',multiple:'multiple',accept:'.png,.jpg,.jpeg,.gif,.webp,.avif,.svg,.bmp',hidden:'hidden'}});
    this.registerDomEvent(upload,'change',()=>{
      const chosen=Array.from(upload.files||[]);upload.value='';
      if(chosen.length)void this.ingestHere(chosen);
    });
    const importBtn=tools.createEl('button',{cls:'aw-lib-tool',attr:{type:'button','aria-label':'导入图片',title:'导入图片'}});
    setIcon(importBtn.createSpan({cls:'aw-lib-tool-icon'}),'upload');importBtn.createSpan({text:'导入'});
    this.registerDomEvent(importBtn,'click',()=>upload.click());

    this.roamBtn=tools.createEl('button',{cls:'aw-lib-tool',attr:{type:'button','aria-label':'随机漫游',title:'随机漫游'}});
    setIcon(this.roamBtn.createSpan({cls:'aw-lib-tool-icon'}),'shuffle');this.roamBtn.createSpan({text:'漫游'});
    this.registerDomEvent(this.roamBtn,'click',()=>{
      this.shuffleSeed=this.shuffleSeed>0?0:(((Date.now()^0x9e3779b9)>>>0)||1);
      this.syncControls();this.refresh(true);
    });

    const search=head.createDiv({cls:'aw-lib-search'});setIcon(search.createSpan({cls:'aw-lib-search-icon'}),'search');
    this.searchEl=search.createEl('input',{attr:{type:'search',placeholder:'搜索素材','aria-label':'搜索素材'}});
    this.registerDomEvent(this.searchEl,'input',event=>{
      this.filter.text=this.searchEl.value;
      if(event?.isComposing)return;
      window.clearTimeout(this.typingTimer);
      this.typingTimer=window.setTimeout(()=>{this.typingTimer=0;this.refresh();},150);
    });
    this.registerDomEvent(this.searchEl,'compositionend',()=>{
      this.filter.text=this.searchEl.value;
      window.clearTimeout(this.typingTimer);
      this.typingTimer=0;this.refresh();
    });
    const bar=head.createDiv({cls:'aw-lib-filters'});
    // Narrow panes have no side list: the scope is a dropdown instead.
    this.scopeEl=bar.createEl('select',{cls:'dropdown aw-lib-pill aw-lib-scope',attr:{'aria-label':'范围'}});
    this.registerDomEvent(this.scopeEl,'change',()=>{const [kind,...rest]=this.scopeEl.value.split(':');this.setScope(kind,rest.join(':'));});
    this.selects={};
    this.colorDot=bar.createSpan({cls:'aw-lib-color-indicator',attr:{'aria-hidden':'true'}});
    for(const [key,list,label] of [['color',L.COLORS,'颜色'],['type',L.TYPES,'类型'],['shape',L.SHAPES,'比例'],['rating',L.RATINGS,'星级'],['sort',L.SORTS,'排序']]){
      const sel=bar.createEl('select',{cls:'dropdown aw-lib-pill',attr:{'aria-label':label}});
      for(const o of list)sel.createEl('option',{text:o.label,attr:{value:o.id}});
      this.registerDomEvent(sel,'change',()=>{
        this.filter[key]=sel.value;
        if(key==='sort')this.shuffleSeed=0;
        this.syncControls();this.saveState();this.refresh(key==='sort');
      });
      this.selects[key]=sel;
    }
    const sizes=bar.createDiv({cls:'aw-lib-sizes',attr:{role:'group','aria-label':'卡片大小'}});
    this.sizeButtons=L.SIZES.map(s=>{
      const b=sizes.createEl('button',{cls:'aw-lib-size',text:s.label[0],attr:{type:'button','aria-label':s.label}});
      b.dataset.size=s.id;this.registerDomEvent(b,'click',()=>{this.filter.size=s.id;this.syncControls();this.saveState();this.refresh(true);});
      return b;
    });
    const body=root.createDiv({cls:'aw-lib-body'});
    this.sideEl=body.createDiv({cls:'aw-lib-side'});
    this.mainEl=body.createDiv({cls:'aw-lib-main'});
    this.gridEl=this.mainEl.createDiv({cls:'aw-lib-grid'});
    this.emptyEl=this.mainEl.createDiv({cls:'aw-lib-empty'});
    this.moreEl=this.mainEl.createDiv({cls:'aw-lib-more',attr:{'aria-hidden':'true'}});

    // Clipboard image paste & external file drop capture (re-binds cleanly if leaf moves to a popout window).
    this.onPaste=event=>{
      const curDoc=root.ownerDocument;
      if(root.offsetParent===null)return;
      const active=curDoc.activeElement;
      const inPane=root.contains(active)||this.app.workspace.activeLeaf===this.leaf;
      if(!inPane||curDoc.querySelector('.modal-container'))return;
      const imgs=extractImageFiles(event.clipboardData?.items?.length?event.clipboardData.items:event.clipboardData?.files);
      if(!imgs.length)return;
      event.preventDefault();
      void this.ingestHere(imgs);
    };
    this.syncPasteDoc();
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.syncPasteDoc()));
    const hasExternalFiles=event=>!this.internalDrag&&Array.from(event.dataTransfer?.types||[]).includes('Files');
    this.registerDomEvent(root,'dragover',event=>{
      if(!hasExternalFiles(event))return;
      event.preventDefault();
      if(event.dataTransfer)event.dataTransfer.dropEffect='copy';
      root.classList.add('is-drop-target');
    });
    this.registerDomEvent(root,'dragleave',event=>{
      if(!event.relatedTarget||!root.contains(event.relatedTarget))root.classList.remove('is-drop-target');
    });
    this.registerDomEvent(root,'drop',event=>{
      root.classList.remove('is-drop-target');
      if(this.internalDrag)return;
      const imgs=extractImageFiles(event.dataTransfer?.files);
      if(!imgs.length)return;
      event.preventDefault();
      void this.ingestHere(imgs);
    });

    this.bindWindowObservers(doc);
    this.syncControls();
    this.refresh(true);
  }
  bindWindowObservers(doc){
    if(!doc||!this.mainEl||!this.moreEl)return;
    const win=doc.defaultView||window;
    this.more?.disconnect();this.resize?.disconnect();
    this.more=null;this.resize=null;
    if(typeof win?.IntersectionObserver==='function'){
      // More cards as the end comes near; observing again re-checks after a page is added.
      this.more=new win.IntersectionObserver(entries=>{
        if(entries.some(e=>e.isIntersecting)&&this.shown<this.list.length){this.loadMore();this.more?.unobserve(this.moreEl);this.more?.observe(this.moreEl);}
      },{root:this.mainEl,rootMargin:'800px 0px'});
      this.more.observe(this.moreEl);
    }
    if(typeof win?.ResizeObserver==='function'){
      // A wider or narrower pane changes the number of columns; a pane shown again catches up.
      this.resize=new win.ResizeObserver(()=>{
        if(!this.mainEl||this.mainEl.offsetParent===null||this.mainEl.clientWidth<=0)return;
        if(this.stale){this.stale=false;this.refresh();return;}
        if(this.columns()!==this.cols.length)this.relayout();
      });
      this.resize.observe(this.mainEl);
    }
  }
  syncPasteDoc(){
    const doc=this.contentEl?.ownerDocument;
    if(!doc||!this.onPaste||doc===this.pasteDoc)return;
    const moved=Boolean(this.pasteDoc);
    this.pasteDoc?.removeEventListener?.('paste',this.onPaste);
    this.pasteDoc=doc;
    doc.addEventListener?.('paste',this.onPaste);
    if(moved){
      this.bindWindowObservers(doc);
      this.scheduleRelayout();
    }
  }
  async onClose(){
    this.pasteDoc?.removeEventListener?.('paste',this.onPaste);
    this.pasteDoc=null;this.onPaste=null;
    window.clearTimeout(this.typingTimer);this.typingTimer=0;
    window.clearTimeout(this.relayoutTimer);this.relayoutTimer=0;
    this.more?.disconnect();this.resize?.disconnect();this.more=null;this.resize=null;this.cards.clear();this.gridEl=null;this.contentEl.empty();
  }
  saveState(){this.app.workspace.requestSaveLayout?.();}
  ingestHere(files){
    const folder=this.filter.scope.kind==='folder'?this.filter.scope.value:'';
    return this.library.ingest(files,{folder,doc:this.contentEl.ownerDocument});
  }
  syncControls(){
    if(!this.selects)return;
    for(const [key,sel] of Object.entries(this.selects))sel.value=this.filter[key];
    for(const b of this.sizeButtons)b.setAttribute('aria-pressed',String(b.dataset.size===this.filter.size));
    this.roamBtn?.setAttribute('aria-pressed',String(this.shuffleSeed>0));
    if(this.colorDot){
      const picked=L.COLORS.find(c=>c.id===this.filter.color);
      this.colorDot.hidden=!picked?.hex;
      if(picked?.hex)this.colorDot.style.background=picked.hex;
    }
    if(this.searchEl&&this.searchEl.value!==this.filter.text)this.searchEl.value=this.filter.text;
  }
  setScope(kind,value=''){
    this.filter.scope={kind,value};
    if(kind==='folder'&&value)this.expandAncestors(value);
    this.saveState();this.refresh();
  }
  // Links are resolved again after every save while typing. A hidden pane (another sidebar tab,
  // a collapsed sidebar) skips that work and catches up when it is shown.
  refreshWhenShown(){
    if(this.mainEl&&this.mainEl.offsetParent===null){this.stale=true;return;}
    this.refresh();
  }
  refresh(force=false){
    if(!this.gridEl)return;
    this.stale=false;
    const all=this.library.items(),needColor=this.filter.color!=='all';
    // Reset stale tag/folder scope when its last image is untagged, moved, or deleted so narrow dropdowns never trap the view.
    const sc=this.filter.scope;
    if((sc.kind==='tag'&&sc.value&&!all.some(i=>i.tags.includes(sc.value)))
      ||(sc.kind==='folder'&&sc.value&&!all.some(i=>i.folder===sc.value||i.folder.startsWith(sc.value+'/')))){
      this.filter.scope={kind:'all',value:''};
      this.saveState();
    }
    const waiting=all.filter(i=>!this.library.failed.has(i.path)&&((this.filter.shape!=='all'&&!i.w)||(needColor&&!this.library.palettes.has(i.path))));
    if(waiting.length)this.library.probe(waiting,this.contentEl.ownerDocument,{needColor});
    const list=L.filterItems(all,this.filter,this.shuffleSeed);
    this.renderSide(all);
    this.countEl.textContent=list.length===all.length?`${all.length}`:`${list.length} / ${all.length}`;
    this.countEl.title=waiting.length?`正在读取剩余 ${waiting.length} 张图片的尺寸或主色`:'';
    const key=this.filter.size+'\n'+this.shuffleSeed+'\n'+list.map(i=>`${i.path}\t${i.mtime}\t${i.size}`).join('\n');
    if(force||key!==this.listKey){this.listKey=key;this.list=list;this.renderGrid();}
    else{this.list=list;for(const item of list){const card=this.cards.get(item.path);if(card)this.fillCard(card,item);}}
  }

  // Side list: scopes, the folder tree and the tags.
  renderSide(all){
    const side=this.sideEl,f=this.filter.scope,doc=side.ownerDocument;
    const unused=all.filter(i=>!i.used).length,rated=all.filter(i=>i.rating>0).length;
    // Links are re-resolved after every pause in typing; redraw only when something shown changed.
    const key=JSON.stringify([f,[...this.expanded],all.length,unused,rated,all.map(i=>i.folder+'\t'+i.tags.join(','))]);
    if(key===this.sideKey)return;
    this.sideKey=key;
    const top=side.scrollTop;side.empty();
    const row=(parent,{kind,value='',icon,text,count,depth=0,tone,title})=>{
      const b=parent.createEl('button',{cls:'aw-lib-row',attr:{type:'button'}});
      b.setAttribute('aria-pressed',String(f.kind===kind&&(f.value||'')===value));
      b.style.setProperty('--aw-lib-depth',String(depth));
      if(tone)b.style.setProperty('--aw-lib-tone',`var(--ds-${tone})`);
      if(title)b.title=title;
      const i=b.createSpan({cls:'aw-lib-row-icon'});setIcon(i,icon);
      b.createSpan({cls:'aw-lib-row-text',text});b.createSpan({cls:'aw-lib-row-count',text:String(count)});
      b.addEventListener('click',()=>this.setScope(kind,value));
      return b;
    };
    const scopes=side.createDiv({cls:'aw-lib-group'});
    row(scopes,{kind:'all',icon:'images',text:'全部素材',count:all.length});
    row(scopes,{kind:'unused',icon:'inbox',text:'待整理',count:unused});
    row(scopes,{kind:'rated',icon:'star',text:'已评星',count:rated});
    const tree=L.folderTree(all);
    if(tree.children.length){
      side.createDiv({cls:'aw-lib-heading',text:'资源目录'});
      const box=side.createDiv({cls:'aw-lib-group'});
      const walk=(node,depth,tone)=>{
        const open=this.expanded.has(node.path);
        const b=row(box,{kind:'folder',value:node.path,icon:open&&node.children.length?'folder-open':'folder',text:node.name,count:node.count,depth,tone,title:node.path});
        if(node.children.length){
          const twist=doc.createElement('span');twist.className='aw-lib-twist';twist.setAttribute('aria-label',open?'收起':'展开');
          setIcon(twist,open?'chevron-down':'chevron-right');b.prepend(twist);
          twist.addEventListener('click',event=>{
            event.stopPropagation();
            if(open)this.expanded.delete(node.path);else this.expanded.add(node.path);
            this.renderSide(this.library.items());
          });
          if(open)for(const child of node.children)walk(child,depth+1,tone);
        }else b.classList.add('is-leaf');
      };
      tree.children.forEach((node,i)=>walk(node,0,TONES[i%TONES.length]));
    }
    const tags=L.tagCounts(all);
    side.createDiv({cls:'aw-lib-heading',text:'标签'});
    const box=side.createDiv({cls:'aw-lib-tags'});
    if(!tags.length)box.createDiv({cls:'aw-lib-hint',text:'右键图片可以加标签。'});
    for(const {tag,count} of tags){
      const b=box.createEl('button',{cls:'aw-lib-tag',attr:{type:'button'}});
      b.setAttribute('aria-pressed',String(f.kind==='tag'&&f.value===tag));
      b.createSpan({text:'#'+tag});b.createSpan({cls:'aw-lib-tag-count',text:String(count)});
      b.addEventListener('click',()=>this.setScope('tag',tag));
    }
    side.scrollTop=top;
    // The same choices as a dropdown, for narrow panes.
    const sel=this.scopeEl;sel.empty();
    const opt=(parent,kind,value,text)=>parent.createEl('option',{text,attr:{value:`${kind}:${value}`}});
    opt(sel,'all','',`全部素材 ${all.length}`);opt(sel,'unused','',`待整理 ${unused}`);opt(sel,'rated','',`已评星 ${rated}`);
    if(tree.children.length){
      const g=sel.createEl('optgroup',{attr:{label:'资源目录'}});
      const walk=(node,depth)=>{opt(g,'folder',node.path,`${'　'.repeat(depth)}${node.name} ${node.count}`);node.children.forEach(c=>walk(c,depth+1));};
      tree.children.forEach(n=>walk(n,0));
    }
    if(tags.length){const g=sel.createEl('optgroup',{attr:{label:'标签'}});for(const {tag,count} of tags)opt(g,'tag',tag,`#${tag} ${count}`);}
    sel.value=`${f.kind}:${f.value||''}`;
    if(sel.selectedIndex<0)sel.value='all:';
  }

  // Grid: columns, filled a page at a time; each card goes to the shortest column.
  columns(){
    const size=L.SIZES.find(s=>s.id===this.filter.size)||L.SIZES[1];
    return L.columnCount(this.mainEl.clientWidth-this.padding(),size.width,GAP);
  }
  padding(){
    const cs=this.mainEl.ownerDocument.defaultView?.getComputedStyle(this.mainEl);
    return (parseFloat(cs?.paddingLeft)||0)+(parseFloat(cs?.paddingRight)||0);
  }
  makeColumns(){
    const n=this.columns();
    this.colWidth=Math.max(1,(this.mainEl.clientWidth-this.padding()-(n-1)*GAP)/n);
    this.heights=Array(n).fill(0);
    this.cols=Array.from({length:n},()=>this.gridEl.createDiv({cls:'aw-lib-col'}));
  }
  renderGrid(){
    window.clearTimeout(this.relayoutTimer);this.relayoutTimer=0;
    const top=this.mainEl.scrollTop;
    this.gridEl.empty();this.cards.clear();this.shown=0;
    this.contentEl.dataset.size=this.filter.size;
    this.makeColumns();
    this.emptyEl.empty();
    if(!this.list.length){
      const all=this.library.items().length;
      this.emptyEl.setText(!all?'笔记库里还没有图片，可直接拖入或按 ⌘V 粘贴图片。':this.filter.scope.kind==='unused'&&!this.filter.text?'所有图片都被笔记引用了。':'没有符合条件的图片。');
    }
    this.loadMore();
    this.mainEl.scrollTop=top;
    // A first page shorter than the pane: let the observer look again.
    if(this.more){this.more.unobserve(this.moreEl);this.more.observe(this.moreEl);}
  }
  loadMore(){
    const batch=this.list.slice(this.shown,this.shown+PAGE);
    L.placeCards(batch,this.heights,this.colWidth,GAP).forEach((col,i)=>this.cols[col].appendChild(this.card(batch[i])));
    this.shown+=batch.length;
    this.moreEl.hidden=this.shown>=this.list.length;
  }
  scheduleRelayout(){
    if(this.relayoutTimer)return;
    this.relayoutTimer=window.setTimeout(()=>{
      this.relayoutTimer=0;
      if(this.gridEl&&this.cols.length>1)this.relayout();
    },120);
  }
  relayout(){
    if(!this.gridEl||!this.mainEl||this.mainEl.clientWidth<=0)return;
    const top=this.mainEl.scrollTop;
    const shown=this.list.slice(0,this.shown).map(item=>{
      const d=this.library.dims.get(item.path);
      return d&&(item.w!==d.w||item.h!==d.h)?{...item,w:d.w,h:d.h}:item;
    });
    this.gridEl.empty();this.makeColumns();
    L.placeCards(shown,this.heights,this.colWidth,GAP).forEach((col,i)=>{const card=this.cards.get(shown[i].path);if(card)this.cols[col].appendChild(card);});
    this.mainEl.scrollTop=top;
  }

  // One picture card: thumbnail with its size and type, name, format and file size, stars, tags.
  card(item){
    const doc=this.contentEl.ownerDocument,file=this.library.file(item.path),mtime=file?.stat?.mtime;
    const card=doc.createElement('div');card.className='aw-lib-card';card.tabIndex=0;card.draggable=true;card.dataset.path=item.path;card.title=item.path;
    const thumb=card.createDiv({cls:'aw-lib-thumb'});
    const img=thumb.createEl('img',{attr:{alt:item.name,loading:'lazy',decoding:'async',draggable:'false'}});
    img.crossOrigin='anonymous';
    if(file)img.src=this.app.vault.getResourcePath(file);
    img.addEventListener('load',()=>{
      if(this.library.stopped||this.library.file(item.path)!==file||file?.stat?.mtime!==mtime)return;
      const prevDims=this.library.dims.get(item.path);
      this.library.setDims(item.path,img.naturalWidth,img.naturalHeight);
      if(!this.library.palettes.has(item.path)){
        const pal=sampleImageColors(img,doc);
        this.library.setPalette(item.path,pal||{colors:[],palette:[]});
      }
      const now=this.library.dims.get(item.path);
      if(now)this.fillDims(card,now.w,now.h);
      const pal=this.library.palettes.get(item.path);
      if(pal)this.fillSwatches(card,pal.palette);
      if(!prevDims&&now&&this.cols.length>1)this.scheduleRelayout();
    },{once:true});
    img.addEventListener('error',()=>{
      if(this.library.stopped||this.library.file(item.path)!==file||file?.stat?.mtime!==mtime)return;
      card.addClass('is-broken');
      if(!this.library.failed.has(item.path)){this.library.failed.add(item.path);this.library.changed();}
    },{once:true});
    const badges=thumb.createDiv({cls:'aw-lib-badges'});
    badges.createSpan({cls:'aw-lib-dims'});
    const kind=L.kindOf(item.ext);
    if(kind!=='still')badges.createSpan({cls:'aw-lib-kind aw-lib-kind-'+kind,text:kind.toUpperCase()});
    thumb.createDiv({cls:'aw-lib-mini-swatches'});
    const caption=card.createDiv({cls:'aw-lib-caption'});
    caption.createDiv({cls:'aw-lib-name',text:item.name});
    const meta=caption.createDiv({cls:'aw-lib-meta'});
    meta.createSpan({cls:'aw-lib-type',text:`${item.ext.toUpperCase()} · ${L.formatSize(item.size)}`});
    const stars=meta.createSpan({cls:'aw-lib-stars',attr:{role:'group','aria-label':'评星'}});
    for(let n=1;n<=5;n++){
      const b=stars.createEl('button',{cls:'aw-lib-star',text:'★',attr:{type:'button','aria-label':`${n} 星`}});
      b.addEventListener('click',event=>{event.stopPropagation();const now=this.library.items().find(i=>i.path===item.path);this.library.setRating(item.path,now?.rating===n?0:n);});
    }
    caption.createDiv({cls:'aw-lib-card-tags'});
    card.addEventListener('click',event=>{
      if(event.defaultPrevented)return;
      if(event.metaKey||event.ctrlKey)this.openFile(item.path);
      else this.inspect(item.path);
    });
    card.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&event.target===card){
        event.preventDefault();
        if(event.metaKey||event.ctrlKey)this.openFile(item.path);
        else this.inspect(item.path);
      }
    });
    card.addEventListener('contextmenu',event=>{event.preventDefault();this.menu(event,item.path);});
    card.addEventListener('dragstart',event=>{this.internalDrag=true;this.drag(event,item.path);});
    card.addEventListener('dragend',()=>{this.internalDrag=false;});
    this.fillCard(card,item);
    this.cards.set(item.path,card);
    return card;
  }
  // The parts of a card that change without a re-render: size, swatches, stars, tags.
  fillCard(card,item){
    this.fillDims(card,item.w,item.h);
    this.fillSwatches(card,item.palette||this.library.palettes.get(item.path)?.palette||[]);
    card.classList.toggle('is-rated',item.rating>0);
    card.querySelectorAll('.aw-lib-star').forEach((b,i)=>b.classList.toggle('is-on',i<item.rating));
    const tags=card.querySelector('.aw-lib-card-tags');
    if(tags.dataset.tags!==item.tags.join('\n')){
      tags.dataset.tags=item.tags.join('\n');tags.empty();
      for(const tag of item.tags){
        const b=tags.createEl('button',{cls:'aw-lib-chip',text:'#'+tag,attr:{type:'button'}});
        b.addEventListener('click',event=>{event.stopPropagation();this.setScope('tag',tag);});
      }
    }
  }
  fillSwatches(card,palette){
    const box=card.querySelector('.aw-lib-mini-swatches');
    if(!box)return;
    const key=(palette||[]).slice(0,4).join(',');
    if(box.dataset.swatches===key)return;
    box.dataset.swatches=key;box.empty();
    for(const hex of (palette||[]).slice(0,4)){
      const dot=box.createSpan({cls:'aw-lib-mini-swatch'});
      dot.style.background=hex;
    }
  }
  fillDims(card,w,h){
    const thumb=card.querySelector('.aw-lib-thumb'),dims=card.querySelector('.aw-lib-dims');
    if(w>0&&h>0){
      // Very tall or wide pictures are cropped to between 2.5:1 and 1:2, as in the layout.
      const ratio=Math.min(2,Math.max(.4,h/w));
      thumb.style.aspectRatio=`1 / ${ratio.toFixed(4)}`;thumb.classList.toggle('is-cropped',ratio!==h/w);
      dims.textContent=`${w}×${h}`;dims.hidden=false;
    }else{thumb.style.aspectRatio='4 / 3';dims.hidden=true;}
  }
  // Actions.
  inspect(path){new ImagePreviewModal(this,path).open();}
  openFile(path){const file=this.library.file(path);if(file)void this.app.workspace.getLeaf('tab').openFile(file);}
  embed(file,source){const link=this.app.fileManager.generateMarkdownLink(file,source);return link.startsWith('!')?link:'!'+link;}
  // Into the note last edited, at its cursor; reading view and other panes are refused.
  insert(path){
    const file=this.library.file(path),leaf=this.library.editableMarkdownLeaf(),view=leaf?.view;
    if(!file)return false;
    if(!view){new Notice('请先在编辑模式下打开一篇笔记。');return false;}
    view.editor.replaceSelection(this.embed(file,view.file?.path||''));
    this.app.workspace.setActiveLeaf(leaf,{focus:true});
    return true;
  }
  async copyText(text,msg,doc=null){
    try{
      const clip=doc?.defaultView?.navigator?.clipboard
        ??this.contentEl.ownerDocument?.defaultView?.navigator?.clipboard
        ??globalThis.activeWindow?.navigator?.clipboard
        ??globalThis.navigator?.clipboard;
      await clip.writeText(text);
      new Notice(msg);
    }catch{new Notice('复制失败。');}
  }
  async copy(path,doc=null){
    const file=this.library.file(path);if(!file)return;
    await this.copyText(this.embed(file,''),'已复制嵌入链接。',doc);
  }
  // Dragged into a note, Obsidian itself writes the embed (its own drag of a file); without
  // that, the embed goes along as text.
  drag(event,path){
    const file=this.library.file(path);if(!file)return;
    const dm=this.app.dragManager;
    if(typeof dm?.dragFile==='function'&&typeof dm.onDragStart==='function')dm.onDragStart(event,dm.dragFile(event,file));
    else event.dataTransfer?.setData('text/plain',this.embed(file,''));
  }
  menu(event,path){
    const file=this.library.file(path);if(!file)return;
    const item=this.library.items().find(i=>i.path===path),menu=new Menu();
    menu.addItem(i=>i.setTitle('大图预览').setIcon('maximize-2').onClick(()=>this.inspect(path)));
    menu.addItem(i=>i.setTitle('在新标签页打开').setIcon('image').onClick(()=>this.openFile(path)));
    menu.addItem(i=>i.setTitle('插入到当前笔记').setIcon('image-plus').onClick(()=>this.insert(path)));
    menu.addItem(i=>i.setTitle('复制嵌入链接').setIcon('link').onClick(()=>void this.copy(path)));
    menu.addSeparator();
    menu.addItem(i=>i.setTitle('编辑标签…').setIcon('tags').onClick(()=>this.editTags(path)));
    if(item?.rating)menu.addItem(i=>i.setTitle('清除星级').setIcon('star-off').onClick(()=>this.library.setRating(path,0)));
    menu.addSeparator();
    const refs=this.library.refsOf(path);
    if(!refs.length)menu.addItem(i=>i.setTitle('没有笔记引用它').setIcon('unlink').setDisabled(true));
    for(const note of refs.slice(0,8))menu.addItem(i=>i.setTitle('引用于：'+basename(note)).setIcon('file-text').onClick(()=>{
      const target=this.app.vault.getAbstractFileByPath(note);if(target instanceof TFile)void this.app.workspace.getLeaf('tab').openFile(target);
    }));
    if(refs.length>8)menu.addItem(i=>i.setTitle(`还有 ${refs.length-8} 篇笔记引用它`).setDisabled(true));
    // Obsidian and other plugins add their own file actions (show in the file list, …).
    this.app.workspace.trigger('file-menu',menu,file,'aw-library',this.leaf);
    menu.showAtMouseEvent(event);
  }
  editTags(path,after){
    const item=this.library.items().find(i=>i.path===path);if(!item)return;
    let targetPath=path;
    const modal=new TagsModal(this.app,{name:item.name+'.'+item.ext,tags:item.tags,known:L.tagCounts(this.library.items()).map(t=>t.tag),path:targetPath},tags=>{
      if(this.library.setTags(targetPath,tags))after?.();
    });
    modal.onPathChange=next=>{targetPath=next;};
    modal.open();
  }
}

// Vault-native Lightbox & Inspector: ← / → keyboard roaming, 1–5 star rating, dominant HEX swatches,
// tag editor, note references, and direct insert/open actions.
class ImagePreviewModal extends Modal{
  constructor(view,path){
    super(view.app);this.app=view.app;this.view=view;this.library=view.library;
    this.path=path;this.zoomed=false;this.vaultRefs=[];this.renderedPoolSig='';
    this.sessionPaths=Array.isArray(view.list)&&view.list.some(i=>i.path===path)?view.list.map(i=>i.path):null;
  }
  pool(){
    const byPath=new Map(this.library.items().map(i=>[i.path,i]));
    if(this.sessionPaths){
      const live=this.sessionPaths.map(p=>byPath.get(p)).filter(Boolean);
      if(live.some(i=>i.path===this.path))return live;
    }
    const list=(this.view.list||[]).map(i=>byPath.get(i.path)).filter(Boolean);
    if(list.some(i=>i.path===this.path))return list;
    const one=byPath.get(this.path);
    return one?[one]:[];
  }
  current(){
    const pool=this.pool(),idx=pool.findIndex(i=>i.path===this.path);
    if(idx>=0)return {item:pool[idx],pool,index:idx};
    const item=this.library.items().find(i=>i.path===this.path)||null;
    return {item,pool,index:-1};
  }
  step(delta){
    const {pool,index}=this.current();
    if(index<0||pool.length<=1)return;
    const next=(index+delta+pool.length)%pool.length;
    this.path=pool[next].path;this.zoomed=false;
    this.render();
  }
  syncPool(){
    this.library.cache=null;
    if(typeof this.library.refreshNow==='function')this.library.refreshNow();
    if(typeof this.view.refresh==='function'&&!this.library.views?.().includes?.(this.view))this.view.refresh();
  }
  onOpen(){
    const el=this.contentEl,doc=el.ownerDocument;
    this.modalEl?.classList?.add?.('aw-lib-modal','aw-lib-lightbox-modal');
    el.addClass('aw-lib-modal');el.addClass('aw-lib-lightbox');
    const affectsImages=(file,p=file?.path)=>Boolean(p&&(!(TFile&&file instanceof TFile)||L.isImage(file.extension||p.split('.').pop())));
    if(typeof this.app?.vault?.on==='function'){
      this.vaultRefs.push(
        this.app.vault.on('delete',file=>{
          if(!file?.path)return;
          if(file.path===this.path||this.path.startsWith(file.path+'/')){
            this.library.cache=null;
            this.close();
            return;
          }
          if(!affectsImages(file))return;
          if(this.sessionPaths)this.sessionPaths=this.sessionPaths.filter(p=>p!==file.path&&!p.startsWith(file.path+'/'));
          this.syncPool();
          const nextSig=this.pool().map(i=>i.path).join('\n');
          if(nextSig!==this.renderedPoolSig)this.render();
        }),
        this.app.vault.on('rename',(file,oldPath)=>{
          if(!file?.path||!oldPath)return;
          const next=oldPath===this.path?file.path:this.path.startsWith(oldPath+'/')?file.path+this.path.slice(oldPath.length):null;
          if(next&&file instanceof TFile&&!L.isImage(file.extension||next.split('.').pop())){
            this.library.cache=null;
            this.close();
            return;
          }
          if(!next&&!affectsImages(file)&&!affectsImages(file,oldPath))return;
          if(next)this.path=next;
          this.syncPool();
          if(this.sessionPaths){
            const inView=new Set((this.view.list||[]).map(i=>i.path));
            this.sessionPaths=this.sessionPaths.map(p=>{
              const moved=p===oldPath?file.path:p.startsWith(oldPath+'/')?file.path+p.slice(oldPath.length):p;
              if(moved===p)return p;
              if(moved===this.path)return moved;
              if(!L.isImage(moved.split('.').pop()))return null;
              return inView.has(moved)?moved:null;
            }).filter(Boolean);
          }
          const nextSig=this.pool().map(i=>i.path).join('\n');
          if(next||nextSig!==this.renderedPoolSig)this.render();
        }),
      );
    }
    this.onKey=event=>{
      const modals=doc.querySelectorAll?.('.modal-container');
      if(modals&&modals.length>1)return;
      const tag=event.target?.tagName;
      if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
      if(event.key==='ArrowLeft'){event.preventDefault();this.step(-1);}
      else if(event.key==='ArrowRight'){event.preventDefault();this.step(1);}
      else if(/^[0-5]$/.test(event.key)&&!event.metaKey&&!event.ctrlKey&&!event.altKey){
        event.preventDefault();
        const n=Number(event.key),cur=this.current().item;
        if(!cur||!this.library.file(cur.path)){this.close();return;}
        this.library.setRating(cur.path,cur.rating===n?0:n);this.render();
      }
    };
    doc.addEventListener?.('keydown',this.onKey);
    this.render();
  }
  render(){
    const el=this.contentEl,doc=el.ownerDocument,{item,pool,index}=this.current();
    this.renderedPoolSig=pool.map(i=>i.path).join('\n');
    el.empty();
    if(!item){this.close();return;}
    this.setTitle(`${item.name}.${item.ext}`);
    const wrap=el.createDiv({cls:'aw-lib-lightbox-body'});
    const stage=wrap.createDiv({cls:'aw-lib-stage'});
    if(pool.length>1){
      const prev=stage.createEl('button',{cls:'aw-lib-nav is-prev',attr:{type:'button','aria-label':'上一张'}});
      setIcon(prev,'chevron-left');prev.addEventListener('click',()=>this.step(-1));
      const next=stage.createEl('button',{cls:'aw-lib-nav is-next',attr:{type:'button','aria-label':'下一张'}});
      setIcon(next,'chevron-right');next.addEventListener('click',()=>this.step(1));
    }
    const frame=stage.createDiv({cls:'aw-lib-stage-frame'+(this.zoomed?' is-zoomed':'')});
    const file=this.library.file(item.path);
    const img=frame.createEl('img',{cls:'aw-lib-stage-img',attr:{alt:item.name}});
    img.crossOrigin='anonymous';
    if(file)img.src=this.app.vault.getResourcePath(file);
    img.addEventListener('click',()=>{this.zoomed=!this.zoomed;frame.classList.toggle('is-zoomed',this.zoomed);});
    if(pool.length>1)stage.createDiv({cls:'aw-lib-stage-counter',text:`${index+1} / ${pool.length}`});

    const side=wrap.createDiv({cls:'aw-lib-inspect'});
    const metaSec=side.createDiv({cls:'aw-lib-inspect-sec'});
    metaSec.createDiv({cls:'aw-lib-inspect-label',text:'信息'});
    const dimsText=metaSec.createDiv({cls:'aw-lib-inspect-val',text:`${item.w&&item.h?`${item.w} × ${item.h} · `:''}${item.ext.toUpperCase()} · ${L.formatSize(item.size)}`});
    if(item.folder){
      const folderBtn=metaSec.createEl('button',{cls:'aw-lib-inspect-folder',text:`目录：${item.folder}`,attr:{type:'button'}});
      folderBtn.addEventListener('click',()=>{this.view.setScope('folder',item.folder);this.close();});
    }

    const rateSec=side.createDiv({cls:'aw-lib-inspect-sec'});
    rateSec.createDiv({cls:'aw-lib-inspect-label',text:'星级'});
    const starRow=rateSec.createDiv({cls:'aw-lib-inspect-stars'});
    for(let n=1;n<=5;n++){
      const b=starRow.createEl('button',{cls:'aw-lib-inspect-star'+(n<=item.rating?' is-on':''),text:'★',attr:{type:'button','aria-label':`${n} 星`}});
      b.addEventListener('click',()=>{
        if(!this.library.file(item.path)){this.close();return;}
        this.library.setRating(item.path,item.rating===n?0:n);this.render();
      });
    }

    const palSec=side.createDiv({cls:'aw-lib-inspect-sec'});
    palSec.createDiv({cls:'aw-lib-inspect-label',text:'主色板'});
    const swatchRow=palSec.createDiv({cls:'aw-lib-swatches'});
    const familyRow=palSec.createDiv({cls:'aw-lib-color-chips'});
    const fillPalette=(palInfo,state='ready')=>{
      swatchRow.empty();familyRow.empty();
      const swatches=palInfo?.palette||[];
      if(!swatches.length){
        const text=state==='loading'?'读取中…':state==='error'?'无法读取图片':'暂无可提取主色';
        swatchRow.createSpan({cls:'aw-lib-hint',text});
        return;
      }
      for(const hex of swatches){
        const chip=swatchRow.createEl('button',{cls:'aw-lib-swatch',attr:{type:'button',title:hex}});
        const dot=chip.createSpan({cls:'aw-lib-swatch-dot'});
        dot.style.background=hex;
        chip.createSpan({cls:'aw-lib-swatch-hex',text:hex});
        chip.addEventListener('click',()=>void this.view.copyText(hex,`已复制色值 ${hex}`,doc));
      }
      for(const cid of palInfo?.colors||[]){
        const def=L.COLORS.find(c=>c.id===cid);
        if(!def)continue;
        const b=familyRow.createEl('button',{cls:'aw-lib-chip',text:`筛选：${def.label}`,attr:{type:'button'}});
        b.addEventListener('click',()=>{this.view.filter.color=cid;this.view.syncControls();this.view.saveState();this.view.refresh();this.close();});
      }
    };
    const existingPal=this.library.palettes.get(item.path);
    fillPalette(existingPal,existingPal?'ready':file?'loading':'error');
    const onImgReady=()=>{
      this.library.setDims(item.path,img.naturalWidth,img.naturalHeight);
      dimsText.textContent=`${img.naturalWidth} × ${img.naturalHeight} · ${item.ext.toUpperCase()} · ${L.formatSize(item.size)}`;
      let pal=this.library.palettes.get(item.path);
      if(!pal){
        pal=sampleImageColors(img,doc)||{colors:[],palette:[]};
        this.library.setPalette(item.path,pal);
      }
      fillPalette(pal,'ready');
    };
    if(img.complete&&img.naturalWidth>0)onImgReady();
    else if(file){
      img.addEventListener('load',onImgReady,{once:true});
      img.addEventListener('error',()=>fillPalette(null,'error'),{once:true});
    }

    const tagSec=side.createDiv({cls:'aw-lib-inspect-sec'});
    tagSec.createDiv({cls:'aw-lib-inspect-label',text:'标签'});
    const tagRow=tagSec.createDiv({cls:'aw-lib-card-tags'});
    for(const tag of item.tags){
      const b=tagRow.createEl('button',{cls:'aw-lib-chip',text:'#'+tag,attr:{type:'button'}});
      b.addEventListener('click',()=>{this.view.setScope('tag',tag);this.close();});
    }
    const editTagBtn=tagRow.createEl('button',{cls:'aw-lib-chip is-action',text:item.tags.length?'编辑…':'+ 添加标签',attr:{type:'button'}});
    editTagBtn.addEventListener('click',()=>this.view.editTags(item.path,()=>this.render()));

    const refSec=side.createDiv({cls:'aw-lib-inspect-sec'});
    const refs=this.library.refsOf(item.path);
    refSec.createDiv({cls:'aw-lib-inspect-label',text:`引用笔记（${refs.length}）`});
    if(!refs.length)refSec.createDiv({cls:'aw-lib-hint',text:'暂未被笔记引用'});
    else{
      const refList=refSec.createDiv({cls:'aw-lib-inspect-refs'});
      for(const note of refs.slice(0,6)){
        const b=refList.createEl('button',{cls:'aw-lib-inspect-ref',text:basename(note),attr:{type:'button',title:note}});
        b.addEventListener('click',()=>{
          const target=this.app.vault.getAbstractFileByPath(note);
          if(target instanceof TFile){void this.app.workspace.getLeaf('tab').openFile(target);this.close();}
        });
      }
    }

    const actions=side.createDiv({cls:'aw-lib-inspect-actions'});
    const insertBtn=actions.createEl('button',{cls:'mod-cta aw-lib-inspect-primary',text:'插入到当前笔记',attr:{type:'button'}});
    insertBtn.addEventListener('click',()=>{if(this.view.insert(item.path))this.close();});
    const subActions=actions.createDiv({cls:'aw-lib-inspect-sub'});
    const copyBtn=subActions.createEl('button',{text:'复制链接',attr:{type:'button'}});
    copyBtn.addEventListener('click',()=>void this.view.copy(item.path,doc));
    const tabBtn=subActions.createEl('button',{text:'新标签打开',attr:{type:'button'}});
    tabBtn.addEventListener('click',()=>{this.view.openFile(item.path);this.close();});
  }
  onClose(){
    for(const ref of this.vaultRefs||[])this.app?.vault?.offref?.(ref);
    this.vaultRefs=[];
    this.contentEl.ownerDocument?.removeEventListener?.('keydown',this.onKey);
    this.contentEl.empty();
  }
}

class TagsModal extends Modal{
  constructor(app,{name,tags,known,path=''},submit){super(app);this.name=name;this.tags=tags;this.known=known;this.path=path;this.submit=submit;this.vaultRefs=[];}
  onOpen(){
    const el=this.contentEl;el.addClass('aw-lib-modal');this.setTitle('编辑标签');
    let input;
    const field=new Setting(el).setName(this.name).addText(t=>{
      input=t.inputEl;t.setValue(this.tags.join(' ')).setPlaceholder('封面 配色 灵感');
      t.inputEl.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();this.done(input.value);}});
    });
    if(this.path&&typeof this.app?.vault?.on==='function'){
      this.vaultRefs.push(
        this.app.vault.on('delete',file=>{
          if(file?.path&&(file.path===this.path||this.path.startsWith(file.path+'/')))this.close();
        }),
        this.app.vault.on('rename',(file,oldPath)=>{
          if(!file?.path||!oldPath)return;
          const next=oldPath===this.path?file.path:this.path.startsWith(oldPath+'/')?file.path+this.path.slice(oldPath.length):null;
          if(!next)return;
          if(file instanceof TFile&&!L.isImage(file.extension||next.split('.').pop())){this.close();return;}
          this.path=next;this.name=next.split('/').pop();
          this.onPathChange?.(next);
          if(typeof field.setName==='function')field.setName(this.name);
        }),
      );
    }
    const others=this.known.filter(t=>!this.tags.includes(t));
    if(others.length){
      const box=el.createDiv({cls:'aw-lib-tags aw-lib-known'});
      for(const tag of others.slice(0,30)){
        const b=box.createEl('button',{cls:'aw-lib-tag',text:'#'+tag,attr:{type:'button'}});
        b.addEventListener('click',()=>{const now=L.parseTags(input.value);if(!now.includes(tag))input.value=[...now,tag].join(' ');b.remove();input.focus();});
      }
    }
    new Setting(el).addButton(b=>b.setButtonText('取消').onClick(()=>this.close())).addButton(b=>b.setButtonText('保存').setCta().onClick(()=>this.done(input.value)));
    window.setTimeout(()=>input?.focus(),0);
  }
  done(text){this.submit(L.parseTags(text));this.close();}
  onClose(){
    for(const ref of this.vaultRefs||[])this.app?.vault?.offref?.(ref);
    this.vaultRefs=[];
    this.contentEl.empty();
  }
}

module.exports={Library,LibraryView,ImagePreviewModal,TagsModal,sampleImageColors,extractImageFiles,cleanFilter,VIEW};

},
"features/markdown-paste.js":(module,exports,__awRequire)=>{
'use strict';
const {Component}=require('obsidian');

// Pasting Markdown source. Code editors such as VS Code put the copied text on the clipboard
// twice: as plain text and as HTML, one <div> per line. Obsidian prefers the HTML and converts
// it to Markdown ("Auto convert HTML"), so every line becomes its own paragraph: a table falls
// apart into rows separated by blank lines. When the clipboard is clearly source text, the
// plain text is pasted as it is instead.

// A Markdown table: a row with a pipe, then a GFM delimiter row containing at least one pipe (| - | - |, - | -, | --- |).
const TABLE=/^[ \t]*\|?[^\n]*\|[^\n]*\r?\n[ \t]*(?:\|[ \t]*:?-+:?[ \t]*\||\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?)[ \t]*$/m;
// Code editors (VS Code and its kin) wrap the copy in one <div> styled white-space: pre. Only
// that outer element counts: rich text from documents and web pages often carries pre-wrap or
// pre-line on inner spans (Google Docs does on every one), and keeps Obsidian's conversion.
const LEAD=/^(?:\s|<meta\b[^>]*>|<\/?(?:html|head|body)\b[^>]*>|<!--[\s\S]*?-->)*/i;
const OUTER=/^<div\b[^>]*?\sstyle\s*=\s*(["'])((?:(?!\1)[\s\S])*)\1/i;
const PRE=/(?:^|;)\s*white-space\s*:\s*pre\s*(?:;|$)/i;
const SINGLE_URL=/^(?:https?:\/\/|mailto:|obsidian:\/\/)[^\s<>]+$/i;
function fromCodeEditor(html){
  const outer=OUTER.exec(html.replace(LEAD,''));
  return !!outer&&PRE.test(outer[2]);
}

// The text to paste instead of Obsidian's HTML conversion, or null to leave the paste alone.
function sourceText(html,text){
  if(!html||!text)return null;
  if(!fromCodeEditor(html)&&!TABLE.test(text))return null;
  return text.replace(/\r\n?/g,'\n');
}

class MarkdownPaste extends Component{
  constructor(plugin){super();this.plugin=plugin;this.app=plugin.app;}
  onload(){this.registerEvent(this.app.workspace.on('editor-paste',(evt,editor)=>this.paste(evt,editor)));}
  paste(evt,editor){
    if(evt.defaultPrevented||!this.plugin.data?.settings?.pasteSource)return;
    // When Obsidian's own "Auto convert HTML" is off, Obsidian already pastes plain text and
    // preserves native behaviours like wrapping a selected label with a pasted URL.
    if(this.app?.vault?.getConfig?.('autoConvertHtml')===false)return;
    const data=evt.clipboardData;
    // Files (pasted images) and Obsidian's own Markdown flavour keep their usual handling.
    if(!data||data.files?.length||data.getData('text/markdown'))return;
    const text=sourceText(data.getData('text/html'),data.getData('text/plain'));
    if(text==null)return;
    // Preserve Obsidian's native URL-over-selection link wrapping ([selection](url)).
    const hasSelection=typeof editor.somethingSelected==='function'?editor.somethingSelected():Boolean(editor.getSelection?.());
    if(hasSelection&&SINGLE_URL.test(text.trim()))return;
    evt.preventDefault();
    // Marked as a paste, like Obsidian's own: counted as writing, and its own undo step.
    editor.replaceSelection(text,'input.paste');
    const cur=editor.getCursor?.('to')||editor.getCursor?.();
    if(cur&&typeof editor.scrollIntoView==='function')editor.scrollIntoView({from:cur,to:cur});
  }
  displaySettings(container,Setting){
    const s=this.plugin.data.settings;
    new Setting(container).setName('粘贴 Markdown 源码保持原样')
      .setDesc('从 VS Code 等代码编辑器复制的内容，或带 Markdown 表格的文字，粘贴时按原文插入，不经过 Obsidian 的「自动转换 HTML」，表格不会被拆成一行一段。其他粘贴不受影响；需要临时按原文粘贴任何内容时，可用 ⌘⇧V（Windows 为 Ctrl+Shift+V）。')
      .addToggle(t=>t.setValue(!!s.pasteSource).onChange(v=>{s.pasteSource=v;this.plugin.changed();}));
  }
}
module.exports={MarkdownPaste,sourceText};

},
"features/typing-motion.js":(module,exports,__awRequire)=>{
'use strict';
const {Component}=require('obsidian');
const {EditorView,ViewPlugin}=require('@codemirror/view');

const IDLE_MS=480;
const MAX_GLIDE_DY=260;
const MAX_GLIDE_DIST=1000;

function shouldActivate({enabled,reducedMotion,hasFocus,editable,rangeCount,empty,vim,blocked}){
  return Boolean(enabled&&!reducedMotion&&hasFocus&&editable&&rangeCount===1&&empty&&!vim&&!blocked);
}

function shouldGlide({hadPos,animate,prevX,prevY,x,y}){
  if(!hadPos||!animate)return false;
  const dx=x-prevX,dy=y-prevY;
  if(Math.abs(dx)<0.5&&Math.abs(dy)<0.5)return false;
  return Math.abs(dy)<=MAX_GLIDE_DY&&Math.hypot(dx,dy)<=MAX_GLIDE_DIST;
}

function caretRect(coords,scrollerRect,scrollLeft,scrollTop,clientLeft=0,clientTop=0){
  if(!coords||!scrollerRect||!(coords.bottom>coords.top))return null;
  const rawX=coords.left-scrollerRect.left+scrollLeft-clientLeft;
  const x=Math.max(0,rawX-0.5);
  const y=coords.top-scrollerRect.top+scrollTop-clientTop;
  const height=Math.max(12,Math.min(96,Math.round(coords.bottom-coords.top)));
  return {x,y,height};
}

function measureCaretCoords(view){
  const sel=view.state?.selection;
  if(!sel||sel.ranges.length!==1||!sel.main.empty)return null;
  const doc=view.dom?.ownerDocument;
  // During IME composition, the live collapsed DOM selection tracks the end of the preedit text
  // without touching selection state, keeping macOS candidate popups anchored natively.
  if(view.composing){
    const domSel=doc?.getSelection?.();
    if(domSel&&domSel.rangeCount>0&&domSel.isCollapsed&&view.contentDOM?.contains?.(domSel.focusNode)){
      const range=domSel.getRangeAt(0);
      const rect=range.getBoundingClientRect?.();
      if(rect&&rect.height>0)return {left:rect.left,top:rect.top,bottom:rect.bottom};
      const rects=range.getClientRects?.();
      if(rects?.length&&rects[0].height>0)return {left:rects[0].left,top:rects[0].top,bottom:rects[0].bottom};
    }
  }
  const c=view.coordsAtPos?.(sel.main.head,sel.main.assoc||1);
  return c&&c.bottom>c.top?c:null;
}

function isVimActive(view,app){
  if(app?.vault?.getConfig?.('vimMode')===true)return true;
  if(view.dom?.classList?.contains?.('cm-fat-cursor'))return true;
  if(view.dom?.closest?.('.cm-vim-mode'))return true;
  if(view.dom?.ownerDocument?.body?.classList?.contains?.('is-vim-mode'))return true;
  return false;
}

function isBlockedEditor(view){
  return Boolean(view.dom?.closest?.('.cm-table-widget,.formula-editor,.mod-image-selected'));
}

function isEditable(view){
  if(view.contentDOM?.getAttribute?.('contenteditable')==='false')return false;
  if(EditorView?.editable&&typeof view.state?.facet==='function'){
    try{if(view.state.facet(EditorView.editable)===false)return false;}catch{}
  }
  return true;
}

class TypingMotion extends Component{
  constructor(plugin){
    super();
    this.plugin=plugin;
    this.app=plugin.app;
    this.instances=new Set();
  }
  onload(){
    this.plugin.registerEditorExtension(this.editorExtension());
    if(typeof this.app?.vault?.on==='function'){
      this.registerEvent(this.app.vault.on('config-changed',key=>{if(key==='vimMode')this.refresh();}));
    }
  }
  onunload(){
    for(const inst of [...this.instances])inst.hide();
    this.instances.clear();
  }
  enabled(){return this.plugin.data?.settings?.smoothCaret!==false;}
  classes(){return this.enabled()?['aw-smooth-caret']:[];}
  refresh(){
    for(const inst of this.instances)inst.schedule(false);
  }
  editorExtension(){
    const host=this;
    return ViewPlugin.fromClass(class{
      constructor(view){
        this.view=view;
        this.doc=view.dom?.ownerDocument;
        this.win=this.doc?.defaultView||globalThis;
        this.measureKey={};
        this.caret=null;
        this.hasPos=false;
        this.prevX=0;
        this.prevY=0;
        this.prevH=0;
        this.idleTimer=null;
        this.idleWin=null;
        this.rafId=null;
        this.rafWin=null;
        this.pendingAnimate=false;
        this.destroyed=false;
        this.mql=this.win.matchMedia?.('(prefers-reduced-motion: reduce)')||null;
        this.onReduced=()=>this.schedule(false);
        this.onCompose=()=>this.schedule(true);
        this.onFocus=()=>this.schedule(false);
        this.onBlur=()=>this.hide();
        this.mql?.addEventListener?.('change',this.onReduced);
        const content=view.contentDOM;
        if(typeof content?.addEventListener==='function'){
          content.addEventListener('compositionstart',this.onCompose);
          content.addEventListener('compositionupdate',this.onCompose);
          content.addEventListener('compositionend',this.onCompose);
          content.addEventListener('focus',this.onFocus);
          content.addEventListener('blur',this.onBlur);
        }
        host.instances.add(this);
        this.schedule(false);
      }
      docOf(){return this.view.dom?.ownerDocument||this.doc;}
      winOf(){return this.docOf()?.defaultView||globalThis;}
      syncWindow(){
        const doc=this.docOf(),win=doc?.defaultView||globalThis;
        if(doc===this.doc&&win===this.win)return win;
        this.mql?.removeEventListener?.('change',this.onReduced);
        this.doc=doc;this.win=win;
        this.mql=win.matchMedia?.('(prefers-reduced-motion: reduce)')||null;
        this.mql?.addEventListener?.('change',this.onReduced);
        return win;
      }
      ensureCaret(){
        const scroller=this.view.scrollDOM,doc=this.docOf();
        if(this.caret&&this.caret.ownerDocument===doc){
          if(scroller&&this.caret.parentNode!==scroller)scroller.appendChild(this.caret);
          return this.caret;
        }
        this.caret?.remove?.();this.caret=null;
        if(!scroller||typeof doc?.createElement!=='function')return null;
        const el=doc.createElement('div');
        el.className='aw-caret';
        el.setAttribute?.('aria-hidden','true');
        scroller.appendChild(el);
        this.caret=el;
        return el;
      }
      clearIdle(){
        if(this.idleTimer!=null){(this.idleWin||this.winOf()).clearTimeout?.(this.idleTimer);this.idleTimer=null;this.idleWin=null;}
      }
      resetIdle(){
        this.clearIdle();
        this.caret?.classList?.remove?.('is-idle');
        const win=this.winOf();
        if(typeof win.setTimeout==='function'){
          this.idleWin=win;
          this.idleTimer=win.setTimeout(()=>{
            this.idleTimer=null;this.idleWin=null;
            if(!this.destroyed&&this.hasPos)this.caret?.classList?.add?.('is-idle');
          },IDLE_MS);
        }
      }
      hide(){
        this.clearIdle();
        this.hasPos=false;
        this.view.dom?.classList?.remove?.('aw-caret-active');
        if(this.caret){
          this.caret.classList?.remove?.('is-visible','is-gliding','is-idle');
        }
      }
      canActivate(){
        this.syncWindow();
        const sel=this.view.state?.selection;
        return shouldActivate({
          enabled:host.enabled(),
          reducedMotion:Boolean(this.mql?.matches),
          hasFocus:Boolean(this.view.hasFocus),
          editable:isEditable(this.view),
          rangeCount:sel?.ranges?.length??0,
          empty:Boolean(sel?.main?.empty),
          vim:isVimActive(this.view,host.app),
          blocked:isBlockedEditor(this.view),
        });
      }
      update(update){
        if(update.focusChanged&&!update.view.hasFocus){this.hide();return;}
        if(update.docChanged||update.selectionSet){this.schedule(true);return;}
        if(update.geometryChanged||update.viewportChanged||update.focusChanged){this.schedule(false);}
      }
      schedule(animate){
        if(this.destroyed)return;
        if(!this.canActivate()){this.hide();return;}
        this.pendingAnimate=this.pendingAnimate||animate;
        const read=view=>{
          if(this.destroyed||!this.canActivate())return null;
          const scroller=view.scrollDOM;
          if(!scroller||typeof scroller.getBoundingClientRect!=='function')return null;
          const coords=measureCaretCoords(view);
          if(!coords)return null;
          return caretRect(coords,scroller.getBoundingClientRect(),scroller.scrollLeft||0,scroller.scrollTop||0,scroller.clientLeft||0,scroller.clientTop||0);
        };
        const write=rect=>{
          const wantAnimate=this.pendingAnimate;
          this.pendingAnimate=false;
          if(this.destroyed||!rect){this.hide();return;}
          const el=this.ensureCaret();
          if(!el)return;
          const moved=!this.hasPos||Math.abs(rect.x-this.prevX)>=0.5||Math.abs(rect.y-this.prevY)>=0.5||rect.height!==this.prevH;
          this.view.dom?.classList?.add?.('aw-caret-active');
          el.classList?.add?.('is-visible');
          // Do not toggle is-gliding off when target coordinates are unchanged, or an in-flight
          // glide would be cut short by a follow-up geometryChanged notification.
          if(!moved)return;
          const glide=shouldGlide({hadPos:this.hasPos,animate:wantAnimate,prevX:this.prevX,prevY:this.prevY,x:rect.x,y:rect.y});
          el.classList?.toggle?.('is-gliding',glide);
          el.style.transform=`translate(${rect.x.toFixed(1)}px, ${rect.y.toFixed(1)}px)`;
          el.style.height=`${rect.height}px`;
          this.prevX=rect.x;
          this.prevY=rect.y;
          this.prevH=rect.height;
          this.hasPos=true;
          this.resetIdle();
        };
        if(typeof this.view.requestMeasure==='function'){
          this.view.requestMeasure({key:this.measureKey,read,write});
          return;
        }
        if(this.rafId!=null)return;
        const win=this.winOf();
        if(typeof win.requestAnimationFrame==='function'){
          this.rafWin=win;
          this.rafId=win.requestAnimationFrame(()=>{this.rafId=null;this.rafWin=null;write(read(this.view));});
        }else write(read(this.view));
      }
      destroy(){
        this.destroyed=true;
        if(this.rafId!=null){(this.rafWin||this.winOf()).cancelAnimationFrame?.(this.rafId);this.rafId=null;this.rafWin=null;}
        this.hide();
        this.mql?.removeEventListener?.('change',this.onReduced);
        const content=this.view.contentDOM;
        if(typeof content?.removeEventListener==='function'){
          content.removeEventListener('compositionstart',this.onCompose);
          content.removeEventListener('compositionupdate',this.onCompose);
          content.removeEventListener('compositionend',this.onCompose);
          content.removeEventListener('focus',this.onFocus);
          content.removeEventListener('blur',this.onBlur);
        }
        this.caret?.remove?.();
        this.caret=null;
        host.instances.delete(this);
      }
    });
  }
  displaySettings(container,Setting){
    const s=this.plugin.data.settings;
    new Setting(container).setName('平滑光标')
      .addToggle(t=>t.setValue(s.smoothCaret!==false).onChange(v=>{
        s.smoothCaret=v;
        this.plugin.applyAppearanceEverywhere();
        this.refresh();
        this.plugin.changed();
      }));
  }
}

module.exports={TypingMotion,shouldActivate,shouldGlide,caretRect,measureCaretCoords,IDLE_MS,MAX_GLIDE_DY,MAX_GLIDE_DIST};

}};
const __awCache=Object.create(null);
function __awRequire(id){if(__awCache[id])return __awCache[id].exports;const m={exports:{}};__awCache[id]=m;__awModules[id](m,m.exports,__awRequire);return m.exports;}
module.exports=__awRequire("main.js");
