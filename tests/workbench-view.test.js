'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,serialize}=require('./helpers/workbench-host');
const cards=f=>f.content.querySelectorAll('.aw-card').map(n=>n.className.split(' ')[1]);
test('board modules share one card anatomy; recent rows and the active tab',()=>{
  const f=fixture();f.view.render();
  for(const card of f.content.querySelectorAll('.aw-card')){
    assert.ok(card.querySelector('.aw-card-icon')&&card.querySelector('.aw-card-title')&&card.querySelector('.aw-panel')&&!card.querySelector('.aw-card-sub'));
  }
  assert.equal(f.content.querySelectorAll('.aw-kpi').length,3);
  assert.equal(f.content.querySelectorAll('.aw-file-row').length,5);
  assert.equal(f.content.querySelector('.aw-file-latest').querySelector('.aw-file-name').textContent,f.files[0].basename);
  assert.equal(f.content.querySelectorAll('.aw-tab').filter(t=>t.attributes['aria-pressed']==='true').length,1);
});
test('view tabs switch to the full recent list and the monthly summary',async()=>{
  const f=fixture();f.view.render();
  await f.content.querySelectorAll('.aw-tab')[1].click();
  assert.deepEqual(cards(f),['aw-card-recent']);assert.equal(f.content.querySelectorAll('.aw-file-row').length,6);
  await f.content.querySelectorAll('.aw-tab')[2].click();
  assert.deepEqual(cards(f),['aw-card-monthly']);
  const rows=f.content.querySelectorAll('tr');assert.equal(rows.length,13);
  assert.ok(rows[1].textContent.includes('1,286'));assert.ok(rows.at(-1).textContent.includes('—'));
  await f.content.querySelectorAll('.aw-tab')[3].click();
  assert.deepEqual(cards(f),['aw-card-weekly']);
  assert.ok(f.content.querySelector('.aw-week-strip'));
  assert.equal(f.content.querySelectorAll('.aw-week-day').length,7);
  await f.content.querySelector('[data-aw-focus="week-prev"]').click();
  assert.equal(f.view.weekOffset,-1);
  await f.content.querySelector('[data-aw-focus="week-now"]').click();
  assert.equal(f.view.weekOffset,0);
});
test('recent rows open the correct note',async()=>{
  const f=fixture();f.view.render();const rows=f.content.querySelectorAll('.aw-file-row');
  await rows[0].click();await rows[1].click();
  assert.deepEqual(f.opened,[f.files[0].path,f.files[1].path]);
});
test('new-note button uses selected folder when available and native settings otherwise',async()=>{
  const f=fixture();f.view.render();await f.content.querySelector('.aw-new-note').click();
  assert.deepEqual(f.nativeCommands,['file-explorer:new-file']);let created=0;
  f.plugin.folderNotes.getFolder=()=>({path:'研究'});f.plugin.folderNotes.createNote=async()=>{created++;};
  await f.view.newNote();assert.equal(created,1);assert.equal(f.nativeCommands.length,1);
});
test('calendar always spans 53 full weeks; range and metric choices persist',async()=>{
  const f=fixture();f.view.render();
  assert.equal(f.content.querySelectorAll('.aw-week').length,53);
  assert.ok(f.content.querySelectorAll('.aw-week').every(week=>week.querySelectorAll('button').length===7));
  const range=f.content.querySelector('[data-aw-focus="range"]');range.focus();await range.click();
  assert.equal(f.plugin.data.settings.range,180);assert.equal(f.plugin.changes,1);
  assert.equal(f.document.activeElement.dataset.awFocus,'range');
  await f.content.querySelector('[data-aw-focus="metric-characters"]').click();
  assert.equal(f.plugin.data.settings.metric,'characters');
  const today=f.view.heatCells.get(f.Core.dayKey());
  assert.match(today.title,/新增字数 1,286 字/);assert.match(today.className,/aw-level-4/);
  const old=f.view.heatCells.get(f.view.calendar[0]);assert.match(old.className,/aw-out/);
});
test('date selection updates the detail card; future cells cannot be selected',async()=>{
  const f=fixture();f.view.render();const today=f.Core.dayKey();
  const before=f.Core.dayKey(f.Core.shiftDay(new Date(),-1));await f.view.heatCells.get(before).click();
  assert.equal(f.view.selectedDate,before);assert.equal(f.content.querySelector('.aw-card-day').querySelector('.aw-card-title').title,before);
  assert.equal(f.view.heatCells.get(before).attributes['aria-pressed'],'true');
  assert.equal(f.view.heatCells.get(today).attributes['aria-pressed'],'false');
  for(const [day,cell] of f.view.heatCells)if(day>today)assert.ok(cell.disabled);
});
test('incremental refresh updates figures without rebuilding the page, including deleted-file state',()=>{
  const f=fixture();f.view.render();const page=f.content.querySelector('.aw-page');
  const today=f.Core.dayKey();f.plugin.data.days[today].characters+=10;f.plugin.data.days[today].files[f.files[0].path]+=10;
  f.view.refresh();assert.equal(f.content.querySelector('.aw-page'),page);assert.equal(f.view.statNumbers.get('characters').textContent,'1,296');
  f.files.shift();f.view.refresh();assert.ok(f.content.querySelectorAll('.aw-day-row').some(row=>row.disabled));
});
test('CSV export writes every recorded day into a new vault file without overwriting',async()=>{
  const f=fixture();f.view.render();await f.content.querySelector('.aw-export').click();await f.view.exportCSV();
  assert.equal(f.created.length,2);assert.notEqual(f.created[0][0],f.created[1][0]);
  assert.ok(f.created[0][1].startsWith('\ufeff'),'BOM lets spreadsheet apps detect UTF-8');
  const lines=f.created[0][1].slice(1).trim().split('\n');
  assert.equal(lines[0],'日期,贡献分,新增字数,编辑分钟,专注分钟,新建笔记,完成任务');
  assert.equal(lines[1],`${f.Core.dayKey()},12.9,1286,0,0,0,0`);
  assert.match(f.created[0][0],/^写作工作台-\d{8}\.csv$/);assert.match(f.created[1][0],/^写作工作台-\d{8}-2\.csv$/);
  const {csvCell}=f;
  assert.equal(csvCell(12.9),'12.9');assert.equal(csvCell(-5),'-5');
  assert.equal(csvCell('=CMD()'),"'=CMD()");assert.equal(csvCell('+1+2'),"'+1+2");
  assert.equal(csvCell('-1+2'),"'-1+2");assert.equal(csvCell('@SUM(A1)'),"'@SUM(A1)");
  assert.equal(csvCell('含,逗号与"引号"'),'"含,逗号与""引号"""');
  assert.equal(csvCell('=带逗号,公式'),'"\'=带逗号,公式"');
});
test('empty vault, exclusion settings and malicious-looking filenames render as text',()=>{
  const f=fixture();f.files.splice(0);f.view.render();assert.equal(f.content.querySelectorAll('.aw-file-row').length,0);assert.ok(f.content.querySelector('.aw-new-note'));
  f.files.push(new f.TFile('研究/<img onerror=alert(1)>.md',Date.now()));f.view.render();
  assert.ok(serialize(f.content).includes('&lt;img onerror=alert(1)&gt;'));
  f.plugin.data.settings.excludedFolders=['研究'];f.view.render();assert.equal(f.content.querySelectorAll('.aw-file-row').length,0);
});
test('closing releases view references and preserves statistics',async()=>{
  const f=fixture();f.view.render();const before=JSON.stringify(f.plugin.data);await f.view.onClose();
  assert.equal(f.content.children.length,0);assert.equal(f.view.heatCells,null);assert.equal(f.view.statNumbers,null);assert.equal(JSON.stringify(f.plugin.data),before);
});
test('palette lives in tone roles, and the dashboard ships without banner images or remote CSS resources',()=>{
  const root=path.resolve(__dirname,'..'),tokens=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8');
  for(const role of ['accent','1','2','3','4','5','neutral'])assert.match(tokens,new RegExp(`--ds-tone-${role}: \\d+,\\d+,\\d+;`));
  assert.match(tokens,/--ds-accent: rgb\(var\(--ds-tone-accent\)\)/);
  // Components derive colour from the tones; no stray hex hues outside tokens.css.
  for(const name of ['shell','typography','components','materials','workbench','figures']){
    const source=fs.readFileSync(path.join(root,`src/styles/${name}.css`),'utf8');
    assert.doesNotMatch(source,/#(?!fff\b|000\b)[0-9a-f]{6}\b/i,name);
  }
  const css=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.doesNotMatch(css,/data:image\/png;base64,/,'no banner image');assert.doesNotMatch(css,/url\(["']?https?:/i);
  assert.ok(css.includes('.aw-card'));assert.ok(css.includes('@container aw'));
  assert.doesNotMatch(css,/aw-backdrop|aw-style-/);
});
test('each metric owns a companion hue shared by its tab, dot and heatmap card',async()=>{
  const f=fixture();f.view.render();
  const pulse=f.content.querySelector('.aw-card-pulse');assert.equal(pulse.style.values['--aw-hue'],'var(--ds-tone-accent)');
  const tabs=f.content.querySelectorAll('.aw-segment-item').map(d=>d.style.values['--aw-hue']);
  assert.deepEqual(tabs,['var(--ds-tone-accent)','var(--ds-tone-4)','var(--ds-tone-2)','var(--ds-tone-3)','var(--ds-tone-1)','var(--ds-tone-5)']);
  await f.content.querySelector('[data-aw-focus="metric-tasks"]').click();
  assert.equal(f.content.querySelector('.aw-card-pulse').style.values['--aw-hue'],'var(--ds-tone-5)');
  assert.equal(f.content.querySelector('.aw-ambient'),null,'no blurred banner glow behind the cards');
});
test('document snippet ships flat borderless chrome with opaque floats and a screen-only figure size guard',()=>{
  const root=path.resolve(__dirname,'..'),css=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  assert.match(css,/mod-sidedock \.workspace-tabs > \.workspace-tab-container \{\s*margin: 0;\s*border: 0;\s*border-radius: 0;\s*background: transparent;\s*box-shadow: none;/,'sidebars sit flat on the window sheet');
  assert.match(css,/\.workspace-split\.mod-root,\s*\.workspace-split\.mod-root :is\([^)]*\.workspace-leaf-content[^)]*\) \{\s*margin: 0;\s*padding: 0;\s*border: 0;\s*border-radius: 0;\s*background: transparent;\s*box-shadow: none;/,'the note sits flat on the window sheet without a separate white card');
  assert.doesNotMatch(css,/\.workspace-split\.mod-root \{--background-primary: transparent;\}/,'root --background-primary stays opaque for Canvas/PDF/popups');
  assert.match(css,/--divider-color: var\(--ds-border\);/,'core structural dividers stay visible');
  assert.match(css,/\.workspace-leaf-resize-handle \{--divider-color: transparent;border-color: transparent;\}/,'resize handles stay invisible at rest');
  assert.match(css,/--ds-frost: var\(--ds-grain\), var\(--ds-glass-sheen\), var\(--ds-paper\);/,'floating surfaces end on an opaque paper layer');
  assert.match(css,/--ds-grain: url\("data:image\/svg\+xml;utf8,<svg [^\n]*<\/svg>"\);\n/,'the grain is one intact declaration');
  assert.match(css,/\.mod-root \.workspace-tabs:not\(\.mod-stacked\) \.workspace-tab-header \{align-self: center;/,'note tabs clear the window top without collapsing stacked vertical spines');
  assert.match(css,/\.mod-root \.workspace-tabs\.mod-stacked \.workspace-leaf \{background: var\(--ds-bg\);/,'stacked tabs keep opaque leaves');
  assert.match(css,/\.notice \{color: var\(--ds-text\);\}/,'notices are white cards, so their text must be dark to be readable');
  assert.match(css,/body:is\(\.theme-light,\.theme-dark\) \{background-color: var\(--ds-bg\);\}/,'non-translucent and detached windows never show a black title bar');
  assert.match(css,/\.workspace \{background: var\(--ds-bg\);\}/,'the default window floor is plain, no wallpaper or gradient');
  assert.doesNotMatch(css,/--ds-wallpaper|radial-gradient\(\d+px/,'no wallpaper and no ambient blooms');
  assert.doesNotMatch(css,/backdrop-filter:\s*blur/,'no CSS backdrop blur anywhere in the snippet');
  assert.doesNotMatch(css,/url\(["']?https?:/);
  assert.match(css,/@media screen \{\s*\.callout\[data-callout="figure"\] \{--aw-figure-max-width: 720px/);
  assert.match(css,/img:not\(\[width\]\) \{max-width:min\(100%, var\(--aw-figure-max-width\)\);\}/);
  assert.match(css,/\.callout\[data-callout="figure"\] img:not\(\[width\]\) \{max-height:var\(--aw-figure-max-height\);object-fit:contain;\}/,'explicit-width portraits are never letterboxed by max-height');
  assert.match(css,/\.callout\[data-callout="figure"\] > \.callout-content \{[^}]*overflow:visible;/,'callout-content never clips the 1px outer image hairline');
  assert.match(css,/\.cm-embed-block:has\(\.callout:is\(\[data-callout="figure"\],\[data-callout="table"\]\)\) \{overflow:visible;\}/,'Live Preview embed block never clips figure/table edges or floating bar');
  assert.match(css,/\[data-callout-metadata="grid-1"\] \{--aw-figure-columns:1;--aw-figure-cell-max:var\(--aw-figure-max-width\);\}/,'grid-1 uses the single-figure 720px cap instead of 420px');
  assert.match(css,/\[data-callout-metadata\^="grid-"\] \.image-embed:has\(> img:not\(\[width\]\)\) \{width:auto;\}/,'in a grid the embed hugs its image, so the resize dot sits on the image corner');
  assert.match(css,/\[data-callout-metadata\^="mosaic-"\] \.image-embed:has\(> img:not\(\[width\]\)\) \{width:auto;\}/,'in a mosaic the embed also hugs its image so tall portraits never letterbox');
  assert.match(css,/body\.theme-dark :is\(\.markdown-rendered,\.markdown-source-view\) \.callout:not\(\[data-callout="figure"\],\[data-callout="table"\]\)/,'dark callout top rim never leaks onto figure or table callouts');
  assert.match(css,/\.callout\[data-callout="figure"\]:is\(\[data-callout-metadata\^="grid-"\],\[data-callout-metadata\^="mosaic-"\]\) > \.callout-content \{display:grid !important;\}/,'print preserves both grid and mosaic layouts');
});
test('the toolbar has no palette chip; one palette ships light and dark twins with identical properties',()=>{
  const f=fixture();f.view.render();assert.equal(f.content.querySelector('[data-aw-focus="palette"]'),null);
  const root=path.resolve(__dirname,'..'),tokens=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8');
  assert.doesNotMatch(tokens,/aw-palette-/);
  const block=selector=>{const m=new RegExp(selector.replace(/\./g,'\\.')+'\\s*\\{([^}]*)\\}').exec(tokens);assert.ok(m,selector);return new Set(m[1].match(/--ds-(?:tone-\w+|bg|paper|text|heading|muted|faint|border|heat-0)(?=\s*:)/g));};
  assert.deepEqual([...block('body.theme-dark')].sort(),[...block('body')].sort());
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(plugin,/@media screen \{[\s\S]*:where\(body\) \{[\s\S]*:where\(body\.theme-dark\) \{/,'plugin tokens use zero-specificity screen-only fallbacks so warm-paper and print tokens always win');
});
test('print resets outrank the token selectors and keep headings and tones dark',()=>{
  const root=path.resolve(__dirname,'..'),print=fs.readFileSync(path.join(root,'src/styles/print.css'),'utf8');
  const reset=/@media print \{[^{]*?(body,[^{]*)\{([^}]*)\}/.exec(print);assert.ok(reset);
  assert.match(reset[1],/body\.theme-dark/);
  for(const token of ['--ds-text:#111','--ds-heading:#111','--ds-tone-accent:34,34,34','--ds-tone-5:68,68,68'])assert.ok(reset[2].includes(token),token);
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  assert.ok(snippet.indexOf('body.theme-dark {')<snippet.indexOf('body, body.theme-light, body.theme-dark {'),'print rules load after the tokens');
});
test('dashboard layers are opaque: frosted card, raised panel, raised chips, recessed tracks',()=>{
  const root=path.resolve(__dirname,'..'),css=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(css,/\.aw-view \.aw-card \{[^}]*background:var\(--ds-frost\);[^}]*var\(--ds-elev-2\)/);
  assert.match(css,/\.aw-view \.aw-panel \{[^}]*background:var\(--ds-paper\);[^}]*var\(--ds-elev-1\)/);
  assert.match(css,/\.aw-view \.aw-segment \{[^}]*background:var\(--ds-inset-bg\);box-shadow:var\(--ds-inset\)/);
  const materials=fs.readFileSync(path.join(root,'src/styles/materials.css'),'utf8');
  assert.doesNotMatch(materials,/backdrop-filter/,'no blur behind opaque cards');
  for(const mode of ['body {','body.theme-dark {']){
    const tokens=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8'),start=tokens.indexOf(mode),block=tokens.slice(start,tokens.indexOf('\n}',start));
    for(const name of ['--ds-elev-1','--ds-elev-2','--ds-elev-3','--ds-inset-bg','--ds-inset','--ds-canvas'])assert.match(block,new RegExp(name+'\\s*:'),mode+name);
  }
});

test('academic captions: table caption above, bold label, adjustable size, print sizes in points',()=>{
  const root=path.resolve(__dirname,'..'),css=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  assert.match(css,/\.aw-caption-label \{[^}]*font-weight:650/);
  assert.match(css,/body\.aw-caption-small \{[^}]*--ds-caption-size/);assert.match(css,/body\.aw-caption-large \{[^}]*--ds-caption-size/);
  const table=/\.callout\[data-callout="table"\] > \.callout-title \{([^}]*)\}/.exec(css);assert.ok(table);assert.match(table[1],/padding:0 0 8px/,'title stays first in DOM order, spaced above the table');
  assert.ok(css.indexOf('body.theme-dark.aw-caption-small')>css.indexOf('body, body.theme-light, body.theme-dark {'),'print caption sizes follow the print reset');
  assert.match(css,/aw-caption-small \{--ds-caption-size:8pt;\}/);assert.match(css,/aw-caption-large \{--ds-caption-size:10pt;\}/);
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(plugin,/body\.aw-figure-tools-off :is\(\.aw-figure-bar/);
  assert.match(plugin,/@media print \{\s*:is\(\.aw-figure-bar,\.aw-figure-resize,\.aw-figure-grip\) \{display:none !important;\}/);
});
test('inside an Obsidian pane the dashboard reaches the card edge and shares one surface with the header',()=>{
  const root=path.resolve(__dirname,'..'),css=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  const leaf='.workspace .workspace-split .workspace-leaf-content[data-type="algorithm-workbench"]';
  assert.ok(css.includes(`${leaf} > .view-content.aw-view {padding:0;background:transparent;}`),'beats Obsidian default view padding');
  assert.ok(css.includes(`${leaf} > .view-header {background:transparent;`));
  assert.ok(css.includes(':where(body) {')&&css.includes(':where(body.theme-dark) {'),'all plugin views and modals inherit zero-specificity fallback tokens without overriding warm-paper');
});

test('the board is a bento grid with KPI, today, trend and monthly modules; no style chip',()=>{
  const f=fixture();f.view.render();
  assert.equal(f.content.querySelector('[data-aw-focus="style"]'),null);
  assert.ok(f.content.querySelector('.aw-bento'));assert.equal(f.content.querySelector('.aw-stack'),null);
  assert.deepEqual(cards(f),['aw-card-today','aw-card-trend','aw-card-pulse','aw-card-day','aw-card-months','aw-card-recent']);
  const kpis=f.content.querySelectorAll('.aw-kpi');
  assert.deepEqual(kpis.map(k=>k.style.values['--aw-hue']),['var(--ds-tone-accent)','var(--ds-tone-4)','var(--ds-tone-2)']);
  assert.ok(kpis.every(k=>k.querySelector('.aw-kpi-glow')&&k.querySelector('.aw-kpi-value')));
  assert.equal(kpis[1].querySelector('strong').textContent,'1,286');
  assert.equal(f.content.querySelector('.aw-card-today').querySelector('.aw-badge').textContent,'12.9 分');
  assert.equal(f.content.querySelectorAll('.aw-progress').length,2);
  const svg=f.content.querySelector('.aw-trend-plot').querySelector('svg');
  assert.equal(svg.getAttribute('aria-label'),null,'no aria-label on <svg> so Obsidian tooltip handler never calls SVGElement.isShown');
  const desc=svg.querySelector('desc');
  assert.ok(desc&&svg.getAttribute('aria-labelledby')===desc.getAttribute('id'));
  assert.match(desc.textContent,/最近 90 天每日贡献分，峰值 12\.9 分/);
  assert.equal(f.content.querySelectorAll('.aw-trend-hit').length,0,'hit groups carry classes as attributes');
  assert.equal(svg.querySelectorAll('rect').length,91,'90 hover areas plus one column for the single active day');
  const bars=f.content.querySelectorAll('.aw-bar-col');assert.equal(bars.length,6);
  assert.ok(bars.at(-1).className.includes('is-current'));
  assert.equal(f.content.querySelector('.aw-card-months').querySelector('.aw-badge').textContent,'本月 1 天活跃');
});
test('bento modules redraw in place when today changes; other views stack full-width cards',()=>{
  const f=fixture();f.view.render();
  const today=f.content.querySelector('.aw-card-today'),kpi=f.content.querySelectorAll('.aw-kpi')[1].querySelector('strong');
  f.plugin.data.days[Object.keys(f.plugin.data.days).sort().at(-1)].characters=2000;
  f.view.refresh();
  assert.equal(f.content.querySelector('.aw-card-today'),today,'no full render');
  assert.equal(today.querySelector('.aw-badge').textContent,'20 分');assert.equal(kpi.textContent,'2,000');
  assert.match(f.content.querySelector('.aw-trend-plot').querySelector('svg').querySelector('desc').textContent,/今天 20 分/);
  f.view.tab='recent';f.view.render();
  assert.ok(f.content.querySelector('.aw-stack'));assert.equal(f.content.querySelectorAll('.aw-kpi').length,0);
});
test('the view is called 写作工作台 with a notebook-and-pen icon, falling back to pencil on older Obsidian',()=>{
  const f=fixture();f.view.render();
  assert.equal(f.view.getDisplayText(),'写作工作台');assert.equal(f.view.getIcon(),'notebook-pen');
  assert.equal(f.content.querySelector('.aw-title').textContent,'写作工作台');
  assert.equal(f.content.querySelector('.aw-card-pulse').querySelector('.aw-card-title').textContent,'年度活跃热力图');
  const old=fixture({getIcon:name=>name==='pencil'?{}:null});
  assert.equal(old.view.getIcon(),'pencil');
  assert.equal(fixture({getIcon:()=>({})}).view.getIcon(),'notebook-pen');
});
test('a live trend redraw keeps the hovered day on show',()=>{
  const f=fixture();f.view.render();
  const plot=f.content.querySelector('.aw-trend-plot');
  const find=(node,test)=>test(node)?node:node.children.map(c=>find(c,test)).find(Boolean)||null;
  const hits=()=>find(plot,n=>n.events?.pointerover);
  hits().dispatch('pointerover',{target:{getAttribute:()=>'29'}});
  const tip=()=>plot.querySelector('.aw-tip');
  assert.match(tip().className,/is-shown/);const date=tip().querySelector('.aw-tip-date').textContent;
  f.plugin.data.days[Object.keys(f.plugin.data.days).sort().at(-1)].characters=2000;
  f.view.refresh();
  assert.match(tip().className,/is-shown/,'still shown after the redraw');
  assert.equal(tip().querySelector('.aw-tip-date').textContent,date);
  hits().dispatch('pointerleave');
  assert.doesNotMatch(tip().className,/is-shown/);
  f.plugin.data.days[Object.keys(f.plugin.data.days).sort().at(-1)].characters=3000;f.view.refresh();
  assert.doesNotMatch(tip().className,/is-shown/,'no tooltip comes back once the pointer has left');
});
test('the view icon is probed once',()=>{
  let probes=0;const f=fixture({getIcon:()=>{probes++;return {};}});
  f.view.render();f.view.getIcon();f.view.getIcon();f.view.render();
  assert.equal(probes,1);
});
test('window glass: warm-paper whole-window fallback and single-tint anti-ghosting native translucency',()=>{
  const root=path.resolve(__dirname,'..'),css=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  const src=fs.readFileSync(path.join(root,'src/styles/window-glass.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  assert.doesNotMatch(src,/base64|\.(png|jpe?g|webp|avif)\b|url\(["']?https?:/i,'no external or raster image files');
  const grains=[...src.matchAll(/--ds-glass-paper-grain: (url\("data:image\/svg\+xml;utf8,<svg [^\n]*<\/svg>"\));\n/g)].map(m=>m[1]);
  assert.equal(grains.length,2,'light and dark fine paper fibre grains');
  for(const grain of grains)assert.match(grain,/<feTurbulence type='fractalNoise'[^>]*stitchTiles='stitch'\/>/,'tiles without seams');
  assert.match(css,/body\.aw-glass:not\(\.is-translucent\):not\(\.is-popout-modal\) \{[^}]*--ds-bg: #fbf8ef;/);
  assert.match(css,/body\.theme-dark\.aw-glass:not\(\.is-translucent\):not\(\.is-popout-modal\) \{[^}]*--ds-bg: #191816;/);
  assert.match(css,/body\.aw-glass:not\(\.is-translucent\):not\(\.is-popout-modal\) \.app-container::before \{/);
  // Anti-ghosting native macOS translucency guardrails (disabled in fullscreen so windows never turn black).
  assert.match(css,/body\.is-translucent:not\(\.is-popout-window\):not\(\.is-popout-modal\):not\(\.is-fullscreen\) \{[^}]*--aw-trans-shell: rgba\(255,255,255,\.05\);[^}]*background: transparent !important;/);
  assert.match(css,/body\.is-translucent:not\(\.is-popout-window\):not\(\.is-popout-modal\):not\(\.is-fullscreen\) \.workspace-split\.mod-root \{\s*background: var\(--aw-trans-shell\) !important;\s*contain: paint;/);
  assert.doesNotMatch(src,/--ds-glass-grain-opacity:\s*1\.[1-9]/,'grain opacity stays within [0, 1]');
  assert.match(css,/html:has\(body:is\(\.is-popout-window,\.is-popout-modal\)\) \{[^}]*background-color: #f5f6f8 !important;/);
  assert.match(css,/html:has\(body\.theme-dark:is\(\.is-popout-window,\.is-popout-modal\)\) \{\s*background-color: #18191c !important;/);
  assert.match(css,/body\.is-translucent:not\(\.is-popout-window\) \.workspace \*[\s\S]*?backdrop-filter: none !important;\s*will-change: auto !important;/);
  assert.match(css,/body\.is-translucent:not\(\.is-popout-window\) :is\(\.workspace-split,\.workspace-tabs,\.workspace-tab-container,\.workspace-leaf,\.workspace-tab-header\) \{\s*transition: none !important;/);
  assert.match(css,/body:is\(\.is-popout-window,\.is-popout-modal\) \{[\s\S]*?background: var\(--ds-bg\) !important;/);
  assert.match(css,/@media \(prefers-reduced-transparency: reduce\)/);
  assert.ok(css.indexOf('Source: src/styles/window-glass.css')<css.indexOf('Source: src/styles/print.css'),'print rules still load last');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.doesNotMatch(plugin,/backdrop-filter:\s*blur/,'plugin stylesheet uses zero backdrop blur');
  assert.match(plugin,/body:is\(\.aw-glass,\.is-translucent\) \.aw-view \{background:transparent;\}/,'the dashboard cards sit directly on the window surface');
});
test('small fixes stay: search text clears its buttons, no permanent divider, no frame around figures, ruler hides the scrollbar',()=>{
  const root=path.resolve(__dirname,'..');
  const css=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8'),plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  assert.match(css,/\.search-input-container input \{padding-inline-end: 32px;text-overflow: ellipsis;\}/);
  assert.match(css,/\.search-input-container:has\(\.input-right-decorator\) input \{padding-inline-end: 64px;\}/,'room for the Aa match-case toggle');
  assert.match(css,/\.workspace-leaf-resize-handle \{--divider-color: transparent;border-color: transparent;\}/,'no permanent vertical divider line on split resize handles');
  assert.match(plugin,/\.cm-embed-block:has\(\.callout\[data-callout="figure"\]\):hover \{box-shadow:none;\}/);
  // Newer Chromium ignores ::-webkit-scrollbar once scrollbar-color is set, so the standard property must be there.
  assert.match(plugin,/\.aw-has-ruler :is\(\.cm-scroller,\.markdown-preview-view\) \{scrollbar-width: none;\}/);
});
test('tables look the same in Live Preview and reading view: academia is excluded through ancestors, one cell spacing, content width',()=>{
  const css=fs.readFileSync(path.join(path.resolve(__dirname,'..'),'dist/snippets/style.css'),'utf8');
  // Live Preview's table widget is itself .markdown-rendered inside the note's .markdown-source-view.
  const slab=css.match(/:is\(\.markdown-rendered,\.markdown-source-view\):not\([^)]*\) table/g);
  assert.equal(slab.length,3);for(const s of slab)assert.match(s,/:not\(\.academia, \.academia \*\)/);
  assert.doesNotMatch(css,/,\.markdown-source-view\):not\(\.academia\) table/,'the slab never excludes academia on the element alone');
  // Obsidian insets the cell-selection overlay with calc(-1 * var(--table-border-width)); a unitless 0 voids it.
  assert.match(css,/--table-border-width: 0px;/);
  assert.doesNotMatch(css,/--table-border-width: 0;/,'unitless 0 hides the Live Preview cell selection');
  const slabRule=css.match(/:not\(\.academia, \.academia \*\) table \{[^}]*\}/)[0];
  assert.doesNotMatch(slabRule,/overflow: hidden/,'rounded by corner cells, so the selection outline is not clipped');
  assert.match(css,/table > thead > tr:first-child > :first-child \{border-start-start-radius: var\(--aw-table-inner-radius, 0px\);\}/);
  // Selection outline: 1.5px, flush with the 1px frame on every side, the frame's own curve only at table corners.
  assert.match(css,/--table-selection-border-width: 1\.5px;/);
  assert.match(slabRule,/--aw-table-frame: 1px;[\s\S]*--aw-table-edge-radius: 0px;/);
  assert.match(css,/:first-child\.is-selected\.start::after \{inset-inline-start: calc\(-1 \* var\(--aw-table-frame, var\(--table-selection-border-width\)\)\);\}/);
  assert.match(css,/tr:last-child > :is\(th,td\)\.is-selected\.bottom::after \{bottom: calc\(-1 \* var\(--aw-table-bottom-reach, var\(--table-selection-border-width\)\)\);\}/);
  assert.match(css,/th:first-child\.is-selected\.top\.start::after \{border-start-start-radius: var\(--aw-table-radius, var\(--table-selection-border-radius\)\);\}/);
  // One cell spacing variable: on the cell in reading view, on .table-cell-wrapper in Live Preview.
  assert.match(css,/:is\(\.markdown-rendered,\.markdown-source-view\) table \{--aw-cell-pad:10px 14px;\}/);
  assert.match(css,/\.experiment table \{--aw-cell-pad:8px 12px;\}/);
  assert.match(css,/\.experiment:not\(\.academia\) table \{--aw-cell-pad: 8px 12px;\}/,'compact cells survive the white slab');
  assert.match(css,/table :is\(th,td\) \{\n[^}]*padding:var\(--aw-cell-pad\);/);
  assert.doesNotMatch(css,/:not\(\.academia, \.academia \*\) table :is\(th,td\) \{[^}]*padding/,'the slab sets the variable, not the padding');
  assert.match(css,/body \.markdown-source-view\.mod-cm6 \.cm-table-widget :is\(th,td\) > \.table-cell-wrapper \{padding:var\(--aw-cell-pad\);\}/);
  // Tables take their content width in both views; only wideTable spans the line without squeezing the add-column button.
  assert.match(css,/:is\(\.markdown-rendered,\.markdown-source-view\) table \{\n  width:auto;max-width:100%;/);
  assert.match(css,/body \.markdown-source-view\.mod-cm6\.wideTable \.cm-table-widget \.table-wrapper \{min-width:100%;width:fit-content;\}/);
  assert.match(css,/\.markdown-rendered:not\(\.cm-table-widget\) :is\(\.table-wrapper,\.el-table\) \{max-width:100%;overflow-x:auto;scrollbar-width:thin;\}/);
  assert.match(css,/\.callout\[data-callout="table"\] > \.callout-content \{width:100%;max-width:100%;min-width:0;padding:0;background:transparent;overflow-x:auto;scrollbar-width:thin;\}/);
  assert.match(css,/--table-row-alt-background-hover: var\(--table-row-background-hover\);/);
  assert.match(css,/\.academia table thead tr \{border:0;background:transparent;\}/);
  assert.match(css,/table > tbody > tr:hover > :is\(td,th\) \{background-color: var\(--table-row-background-hover\);\}/);
  assert.doesNotMatch(css,/:is\(:not\(\.academia\),\.wideTable\) \.cm-table-widget \.table-wrapper/,'no forced full width in Live Preview');
  // Header labels stay on one line, so a short column is never squeezed to one Chinese character.
  assert.match(css,/table > thead \{--table-white-space: nowrap;\}/);
  // A captioned table shrinks with its table so the caption stays centred over it.
  assert.match(css,/\.callout\[data-callout="table"\]:not\(\.wideTable \*\) \{width: fit-content;max-width: 100%;margin-inline: auto;align-items: center;\}/);
});

test('regression guards: keyboard range menu, dark-mode borders, tooltip clamp, print callout reset, status bar and lightbox bounds',()=>{
  const root=path.resolve(__dirname,'..');
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  // Keyboard chooseRange anchors to button bounds instead of (0, 0).
  const shownPos=[];
  const f=fixture({Menu:class{addItem(fn){fn({setTitle(){return this;},setChecked(){return this;},onClick(){return this;}});}showAtPosition(p){shownPos.push(p);}showAtMouseEvent(){shownPos.push('mouse');}}});
  f.view.chooseRange({clientX:0,clientY:0,currentTarget:{getBoundingClientRect:()=>({left:120,bottom:64})}});
  assert.equal(shownPos.length,1);assert.equal(shownPos[0].x,120);assert.equal(shownPos[0].y,68);
  // Trend tooltip clamps smoothly across [0%, 100%]; dark mode gridlines and dividers use --ds-border / --ds-rule.
  assert.match(plugin,/\.aw-view \.aw-tip \{[^}]*transform: translate\(calc\(-100% \* var\(--aw-x, \.5\)\), -6px\);/);
  assert.match(plugin,/\.aw-view \.aw-trend-grid line \{stroke: var\(--ds-border\);/);
  assert.match(plugin,/\.aw-view \.aw-kpi-foot \{[^}]*border-top: 1px dashed var\(--ds-border\);/);
  assert.match(snippet,/\.callout\[data-callout="diagram"\] \{[^}]*border: 1px solid var\(--ds-border\);/);
  // Lightbox stage stays bounded inside the modal when zoomed and within Obsidian's 85vh modal cap.
  assert.match(plugin,/\.aw-lib-lightbox-body \{[^}]*grid-template-rows: minmax\(0, 1fr\);[^}]*height: min\(76vh, 680px, calc\(85vh - 96px\)\);/);
  // Status bar stays opaque on the window sheet; print resets callouts cleanly even from dark mode.
  assert.match(snippet,/\.status-bar \{[^}]*background: var\(--ds-bg\);/);
  const print=snippet.slice(snippet.lastIndexOf('Source: src/styles/print.css'));
  assert.match(print,/body:is\(\.theme-light,\.theme-dark\) :is\(\.markdown-rendered,\.markdown-source-view\) \.callout:not\(\[data-callout="figure"\],\[data-callout="table"\],\[data-callout="diagram"\]\)/);
  assert.match(print,/background-image:none;/);
  assert.match(print,/\.markdown-rendered :not\(pre\) > code \{[^}]*box-shadow:none;/);
});

test('round-2 Obsidian 1.15.1 CSS compatibility guards: callout color, table header, inline code, stacked tabs, RTL and bento grid',()=>{
  const root=path.resolve(__dirname,'..');
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  // 1. --callout-color uses valid CSS <color> (rgb(...)) + color-mix() for Obsidian 1.15.1 compatibility.
  assert.match(snippet,/\.callout\[data-callout\] \{--callout-color: rgb\(var\(--ds-tone-accent\)\);\}/);
  assert.match(snippet,/color-mix\(in srgb, var\(--callout-color\) 8\.5%, transparent\)/);
  assert.match(snippet,/\.callout\[data-callout="diagram"\] \{\s*--callout-color: rgb\(var\(--ds-tone-neutral\)\);/);
  // 2. Table thead tr stays transparent so rounded header corners never bleed.
  assert.match(snippet,/table > thead > tr \{background-color: transparent;\}/);
  // 3. Reading View keeps Obsidian native list indentation (no 1.6em override).
  assert.doesNotMatch(snippet,/\.markdown-rendered :is\(ul,ol\) \{padding-inline-start: 1\.6em;\}/);
  // 4. Inline code scales proportionally (.875em) in headings and unifies Live Preview backticks without tainting indented code blocks or compounding nested spans.
  assert.match(snippet,/\.markdown-rendered :not\(pre\) > code \{[^}]*font-size:\.875em;/);
  assert.match(snippet,/\.cm-s-obsidian span\.cm-inline-code:not\(\.cm-hmd-indented-code\) \{font-family:var\(--ds-font-mono\);font-size:\.875em;\}/);
  assert.match(snippet,/\.cm-line:not\(\.HyperMD-codeblock\) \.cm-inline-code\.cm-formatting:not\(\.cm-hmd-indented-code\)/);
  assert.match(snippet,/\.cm-s-obsidian \.HyperMD-table-row span\.cm-inline-code \{font-size:inherit;\}/);
  // 5. Stacked tabs use single 1px physical border-left on leaves & non-first headers (Obsidian lays out stacked siblings physically L->R in both LTR and RTL); Settings modal divider beats core; RTL logical properties.
  assert.match(snippet,/\.workspace-tabs\.mod-stacked \.workspace-leaf \{background: var\(--ds-bg\);border-left: 1px solid var\(--ds-border\);border-right: 0;\}/);
  assert.match(snippet,/\.workspace-tabs\.mod-stacked \.workspace-tab-container \.workspace-tab-header \{background: var\(--ds-shell\);box-shadow: none;border-left: 1px solid var\(--ds-border\);border-right: 0;\}/);
  assert.match(snippet,/\.workspace-tabs\.mod-stacked \.workspace-tab-container \.workspace-tab-header:first-child \{border-left: 0;\}/);
  assert.match(snippet,/\.modal\.mod-settings \.vertical-tab-header,\s*\.vertical-tab-header \{background: var\(--ds-shell\);border-inline-end: 1px solid var\(--ds-border\);\}/);
  assert.match(snippet,/body\.mod-rtl:is\(\.theme-light,\.theme-dark\) \{--nav-item-padding: 6px 22px 6px 12px;\}/);
  assert.match(snippet,/\.search-input-container \{--input-height: 34px;\}/);
  assert.match(snippet,/--interactive-hover: color-mix\(in srgb, var\(--ds-heading\) 6%, var\(--ds-paper\)\);/);
  assert.match(snippet,/--file-header-background-focused: transparent;/);
  assert.match(snippet,/--tab-inner-background-hover: transparent;/);
  assert.match(snippet,/--text-on-accent: #fff;/);
  // 6. Translucent window rules stay inside @media screen and never double-tint .titlebar.
  const wg=fs.readFileSync(path.join(root,'src/styles/window-glass.css'),'utf8');
  assert.doesNotMatch(wg,/\.workspace-ribbon,\.titlebar/);
  assert.match(wg,/\.workspace-tab-container \.workspace-tab-header\.is-active \{\s*background: var\(--ds-paper\) !important;\s*box-shadow: none !important;/);
  // 7. Workbench bento day stats align cleanly across 1160px (3 cols) & 600px (2 cols), disabled chips never animate, selected cells keep ring on hover, print hides active tooltips.
  assert.match(plugin,/@container aw \(max-width:1160px\) \{\s*\.aw-view \.aw-bento \.aw-card-day \.aw-stats \{grid-template-columns: repeat\(3,minmax\(0,1fr\)\);\}/);
  assert.match(plugin,/@container aw \(max-width:600px\) \{\s*\.aw-view \.aw-bento \.aw-card-day \.aw-stats \{grid-template-columns: repeat\(2,minmax\(0,1fr\)\);\}/);
  assert.match(plugin,/:not\(\[aria-pressed="true"\]\):not\(:disabled\):hover/);
  assert.match(plugin,/button\.aw-cell:hover:not\(:disabled\):not\(\[aria-pressed="true"\]\)/);
  assert.match(plugin,/\.aw-view \.aw-tip\.is-shown \{display: none !important;\}/);
  // 8. Round-3 callout blend-mode reset, diagram rows narrow wrap, summary modal wrap, Lightbox block ellipsis & reduced-motion override.
  assert.match(snippet,/\.callout:not\(\[data-callout="figure"\],\[data-callout="table"\]\) \{[^}]*mix-blend-mode: normal;/);
  assert.match(snippet,/\.callout\[data-callout="diagram"\]\[data-callout-metadata="rows"\] > \.callout-content > ul > li \{position: relative;display: flow-root;/);
  assert.match(plugin,/\.aw-annot-modal button\.aw-annot-summary-item \{[^}]*white-space: normal;/);
  assert.match(plugin,/\.aw-lib-modal button\.aw-lib-inspect-folder,\s*\.aw-lib-modal button\.aw-lib-inspect-ref \{\s*display: block;/);
  assert.match(plugin,/@media \(prefers-reduced-motion:reduce\) \{\s*\.aw-ruler,[\s\S]*?transition: none !important;/);
  // 9. Round-4 guards: KPI 780px / Weekly 1100px breakpoints, RTL logical properties, Lightbox 85vh cap, mobile view-header & tag-bg, vault-profile transparency, [!table] print overflow, annotation modal 580px & scroll-ruler narrow/RTL.
  assert.match(plugin,/@container aw \(max-width:780px\) \{\s*\.aw-view \.aw-bento \{gap: 14px;\}\s*\.aw-view \.aw-bento > \.aw-kpi \{grid-column: span 12;/);
  assert.match(plugin,/@container aw \(max-width:1100px\) \{\s*\.aw-view \.aw-stats \{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}/);
  assert.match(plugin,/\.aw-view \.aw-kpi-foot strong \{margin-inline-start: auto;/);
  assert.match(plugin,/\.aw-lib-tools \{margin-inline-start: auto;/);
  assert.match(plugin,/\.aw-ac-group-count \{flex: none;margin-inline-start: auto;/);
  assert.match(plugin,/@media \(max-width: 720px\) \{\s*\.aw-lib-lightbox-body \{[^}]*max-height: calc\(85vh - 96px\);/);
  assert.match(plugin,/@media \(max-width: 580px\) \{\.aw-annot-modal \.aw-annot-pickers \{grid-template-columns: 1fr;\}\}/);
  assert.match(plugin,/\.aw-ruler-item \{\s*padding-block: 5px;\s*padding-inline: calc\(8px \+ var\(--aw-head-indent, 0\) \* 11px\) 8px;/);
  assert.match(snippet,/--file-margins-x: var\(--ds-page-inset\);/);
  assert.match(snippet,/body\.is-mobile:is\(\.theme-light,\.theme-dark\) \{\s*--tag-background: rgba\(var\(--ds-tone-amber\),\.1\);/);
  assert.match(snippet,/body:not\(\.is-mobile\) \.workspace \.workspace-split\.mod-sidedock \.workspace-sidedock-vault-profile \{background-color: transparent;border-top: 0;\}/);
  assert.match(snippet,/body:not\(\.is-mobile\) \.workspace-split\.mod-root \.view-header \{margin: 0;padding: 0 10px;/);
  assert.match(snippet,/\.callout\[data-callout="table"\] > \.callout-content \{display:block !important;height:auto !important;overflow:visible;\}/);
  // 10. Round-5 guards: Dark Mode core accent controls contrast, clickable-icon hover preservation, macOS Settings dropdown, dark print <mark> & --code-tag, forced-colors, Decor RTL/mobile/z-index, Find bar transparency, --icon-color-active, unresolved/external links, and table add-btn border.
  assert.match(snippet,/body\.theme-dark :is\([\s\S]*?\.tag-pane-tag\.is-active[\s\S]*?\.flair\.mod-pop[\s\S]*?\) \{\s*color: var\(--ds-on-accent\);/);
  assert.match(snippet,/@media \(hover: hover\) \{\s*\.clickable-icon:not\(\.is-active,\.mod-warning,\.mod-cta,\.metadata-property-warning-icon,\[aria-disabled="true"\],:disabled\):hover/);
  assert.match(snippet,/body\.mod-macos:not\(\.is-mobile\) \.modal\.mod-settings :is\(select\.dropdown,\.combobox-button\):not\(:focus-visible\)[\s\S]*?box-shadow: none;/);
  assert.match(snippet,/--code-tag:#222;/);
  assert.match(snippet,/color-scheme:light;/);
  assert.match(snippet,/\.print \.markdown-preview-view mark \{color:var\(--ds-text\);\}/);
  assert.match(snippet,/--icon-color-active: var\(--ds-accent\);/);
  assert.match(snippet,/--link-external-decoration: none;/);
  assert.match(snippet,/:is\(\.internal-link\.is-unresolved,\.cm-s-obsidian \.is-unresolved \.cm-underline,\.is-unresolved \.cm-underline\) \{text-decoration: underline dashed/);
  assert.match(snippet,/--table-add-button-border-width: 1px;/);
  assert.match(snippet,/\.mod-active \.document-search-container \{background-color: var\(--ds-bg\);\}/);
  assert.match(plugin,/inset-inline-end: 28px;/);
  assert.match(plugin,/body\.is-mobile \.aw-decor,\s*body\.is-screenshotting \.aw-decor/);
  assert.match(plugin,/@media \(forced-colors:active\) \{[\s\S]*?\.aw-has-ruler \.aw-ruler \{display: none !important;\}/);
  // 11. Round-6 CSS guards: dark table drag handle token, macOS dropdown focus ring, LP/Properties/print unresolved links,
  //     dark active chevron/dragged tag contrast, library GIF/SVG contrast, forced-colors focus/bars, LP <hr>, double focus ring,
  //     diagram rows flow-root, ruler z-index, translucent graph-controls, annotation center filename truncation and RTL text-align.
  assert.match(snippet,/body\.theme-dark \{\s*--table-drag-handle-color-active: var\(--ds-on-accent\);\s*--checkbox-marker-color: var\(--ds-on-accent\);/);
  assert.match(snippet,/body\.mod-macos:not\(\.is-mobile\) \.modal\.mod-settings :is\(select\.dropdown,\.combobox-button\):focus-visible \{box-shadow: 0 0 0 2px var\(--ds-accent\);\}/);
  assert.match(snippet,/--link-unresolved-decoration-style: dashed;/);
  assert.match(snippet,/\.metadata-property-value \.clickable-icon:not\([^)]*\):hover \{background-color: transparent;\}/);
  assert.match(snippet,/button:where\(:not\(\.mod-cta,\.mod-warning,\.mod-destructive,\.clickable-icon\)\):focus-visible \{box-shadow: var\(--input-shadow\);outline: 2px solid var\(--ds-accent\);/);
  assert.match(snippet,/\.markdown-source-view\.mod-cm6 \.hr\.cm-line hr \{height:1px;border:0;background:linear-gradient/);
  assert.match(snippet,/\.graph-controls:not\(\.is-close\) \{\s*background: color-mix\(in srgb, var\(--ds-paper\) 84%, transparent\) !important;/);
  assert.match(plugin,/body\.theme-dark \.aw-lib-badges > \.aw-lib-kind-gif \{color: var\(--ds-on-accent, #18191c\);/);
  assert.match(plugin,/\.aw-lib-card:focus-visible,\s*body\.theme-dark \.aw-lib-card:focus-visible \{outline: 2px solid Highlight;/);
  assert.match(plugin,/\.aw-ac \.aw-ac-group-name \{[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/);
  assert.match(plugin,/\.aw-annot-pin \.aw-annot-text \{[\s\S]*?text-align: start;/);
  assert.match(plugin,/body:is\(\.theme-light,\.theme-dark\) \.aw-ruler \{[\s\S]*?z-index: 12;/);
  assert.match(plugin,/\.aw-ruler:hover,body:is\(\.theme-light,\.theme-dark\) \.aw-ruler\.is-dragging \{opacity: 1;z-index: 25;\}/);
  assert.match(plugin,/\.aw-view \.aw-segment-item\[aria-pressed="true"\] \{border:1px solid Highlight;/);
  assert.match(plugin,/button\.aw-figure-option\[aria-pressed="true"\] \{border:1px solid Highlight;/);
  const mat=fs.readFileSync(path.join(root,'src/styles/materials.css'),'utf8');
  assert.ok(mat.lastIndexOf('@media (forced-colors:active)')>mat.indexOf('border-color: transparent;'),'materials.css forced-colors block comes after transparent CTA border');
});

test('round-7 CSS guards: WCAG AA light tones, button focus/CTA loading, dark toggles/checkboxes/sync, RTL, mobile, print, forced-colors and PDF isolation',()=>{
  const root=path.resolve(__dirname,'..');
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  const tokens=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8');

  // CSS-9: All 7 light-mode tones meet WCAG AA (>= 4.5:1) against both cool (#f5f6f8) and warm (#fbf8ef) surfaces,
  // and completed checklists use --ds-muted instead of low-contrast --ds-faint.
  const lightBlock=tokens.slice(tokens.indexOf('body {'),tokens.indexOf('\n}',tokens.indexOf('body {')));
  const lin=c=>{const s=c/255;return s<=0.03928?s/12.92:((s+0.055)/1.055)**2.4;};
  const lum=([r,g,b])=>0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b);
  const cr=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
  for(const role of ['accent','1','2','3','4','5','neutral','amber']){
    const m=new RegExp(`--ds-tone-${role}:\\s*(\\d+),(\\d+),(\\d+);`).exec(lightBlock);
    assert.ok(m,role);
    const rgb=[Number(m[1]),Number(m[2]),Number(m[3])];
    assert.ok(cr(rgb,[245,246,248])>=4.5,`light tone-${role} passes AA on cool #f5f6f8`);
    assert.ok(cr(rgb,[251,248,239])>=4.5,`light tone-${role} passes AA on warm #fbf8ef`);
  }
  assert.match(snippet,/--checklist-done-color: var\(--ds-muted\);/);

  // CSS-1, CSS-2, CSS-3, CSS-5, CSS-6, CSS-7, CSS-8, CSS-10, CSS-11, CSS-12, CSS-13, CSS-14, CSS-15, CSS-16.
  assert.match(snippet,/code:is\(:last-child,:has\(\+ :is\(ul,ol\)\)\):not\(\.aw-diagram-inline-code\)/);
  assert.match(snippet,/white-space: normal;overflow-wrap: anywhere;text-align: end;/);
  assert.match(snippet,/:is\(\.markdown-rendered,\.markdown-source-view\) \.pdf-embed \{position:relative;z-index:1;isolation:isolate;\}/);
  assert.match(snippet,/\.workspace \.workspace-split\.mod-sidedock \.workspace-tab-header:not\(\.is-active\):hover \{background: var\(--ds-surface-hover\);box-shadow: none;\}/);
  assert.match(snippet,/button\.mod-cta:not\(\.mod-destructive\) \{[\s\S]*?--text-color: var\(--ds-on-accent\);/);
  assert.match(snippet,/button\.mod-cta\.mod-loading \{color: transparent;\}/);
  assert.match(snippet,/button:is\(\.mod-warning,\.mod-destructive\):focus-visible \{box-shadow: var\(--input-shadow\);outline: 2px solid/);
  assert.match(snippet,/body\.theme-dark \.checkbox-container\.is-enabled \{--toggle-thumb-color: var\(--ds-on-accent\);\}/);
  assert.match(snippet,/body\.theme-dark \.attachments-gallery \.download-attachment-item \{--checkbox-marker-color: var\(--ds-on-accent\);\}/);
  assert.match(snippet,/\.sync-history-list-item-header\.is-active/);
  assert.match(snippet,/body\.is-mobile \.menu \{border: 0;\}/);
  assert.match(snippet,/body\.is-mobile \.modal:is\(\.mod-settings,\.mod-community-modal\) \{--settings-background: var\(--ds-shell\);--setting-items-background: var\(--ds-paper\);\}/);
  assert.match(snippet,/--aw-figure-align:left; --aw-figure-justify:left;/);
  assert.match(snippet,/--aw-figure-align:right; --aw-figure-justify:right;/);
  const print=snippet.slice(snippet.lastIndexOf('Source: src/styles/print.css'));
  assert.match(print,/\.markdown-rendered hr,\s*\.markdown-source-view\.mod-cm6 \.hr\.cm-line hr \{height:0;border:0;border-top:1px solid #bbb;background:none;\}/);
  assert.match(print,/\.markdown-rendered \.callout\[data-callout="figure"\]:is\(\[data-callout-metadata\^="grid-"\],\[data-callout-metadata\^="mosaic-"\]\) img:not\(\[width\]\) \{width:auto;margin-inline:auto;\}/);
  assert.match(plugin,/\.aw-lib-modal \.aw-lib-nav\.is-prev \{inset-inline-start: 12px;\}/);
  assert.match(plugin,/\.aw-lib-modal \.aw-lib-nav\.is-next \{inset-inline-end: 12px;\}/);
  assert.match(plugin,/body\.mod-rtl button\.aw-figure-option\.aw-flip svg\.svg-icon \{transform:scaleX\(-1\);\}/);
  assert.match(plugin,/\.aw-annot\.aw-annot-in-margin \.aw-annot-pin \.aw-annot-text \{[\s\S]*?text-align: left;/);
  assert.match(plugin,/@media \(forced-colors: active\) \{\s*\.aw-caret \{display: none !important;/);
  assert.match(plugin,/\.aw-view :is\(button\.aw-cell,\.aw-legend i\)\.aw-level-4 \{border:1px solid Highlight;background:Highlight;\}/);
});

test('round-8 CSS guards: modal tokens & phone bottom sheets, RTL figure toolbar, translucent focus/search, dark WCAG AA tones, lightbox counter, code-tag, nested diagram tags, mosaic multi-paragraph spans, forced-colors stars and print rainbow',()=>{
  const root=path.resolve(__dirname,'..');
  const snippet=fs.readFileSync(path.join(root,'dist/snippets/style.css'),'utf8');
  const plugin=fs.readFileSync(path.join(root,'dist/algorithm-workbench/styles.css'),'utf8');
  const tokens=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8');

  const lin=c=>{const s=c/255;return s<=0.03928?s/12.92:((s+0.055)/1.055)**2.4;};
  const lum=([r,g,b])=>0.2126*lin(r)+0.7152*lin(g)+0.722*0+0.0722*lin(b);
  const cr=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
  const blend=(fg,bg,a)=>fg.map((v,i)=>v*a+bg[i]*(1-a));

  // CSS-7 & CSS-18: Dark accent on --ds-accent-soft (over both paper & surface), dark badges (tone-1..5) >= 4.5:1,
  // and Light --ds-faint >= 3.0:1 (WCAG 1.4.11) on both cool and warm backgrounds.
  const darkBlock=tokens.slice(tokens.indexOf('body.theme-dark {'));
  const readRgb=(blk,name)=>{const m=new RegExp(`${name}:\\s*(\\d+),(\\d+),(\\d+);`).exec(blk);assert.ok(m,name);return [Number(m[1]),Number(m[2]),Number(m[3])];};
  const darkAccent=readRgb(darkBlock,'--ds-tone-accent');
  assert.ok(cr(darkAccent,blend(darkAccent,[33,35,40],0.18))>=4.5,'dark accent on accent-soft/paper >= 4.5:1');
  assert.ok(cr(darkAccent,blend(darkAccent,[38,41,48],0.18))>=4.5,'dark accent on accent-soft/surface >= 4.5:1');
  assert.ok(cr(darkAccent,[20,22,27])>=4.5,'dark --ds-on-accent on --ds-accent >= 4.5:1');
  for(const role of ['1','2','3','4','5']){
    const rgb=readRgb(darkBlock,`--ds-tone-${role}`);
    assert.ok(cr(rgb,blend(rgb,[33,35,40],0.11))>=4.5,`dark badge tone-${role} >= 4.5:1`);
  }
  const lightBlock=tokens.slice(tokens.indexOf('body {'),tokens.indexOf('\n}',tokens.indexOf('body {')));
  const faintHex=/--ds-faint:\s*#([0-9a-f]{6});/i.exec(lightBlock);
  assert.ok(faintHex);
  const faintRgb=[0,2,4].map(i=>parseInt(faintHex[1].slice(i,i+2),16));
  assert.ok(cr(faintRgb,[245,246,248])>=3.0,'light --ds-faint >= 3.0:1 on cool');
  assert.ok(cr(faintRgb,[247,243,235])>=3.0,'light --ds-faint >= 3.0:1 on warm');

  // CSS-1, CSS-2, CSS-12, CSS-16, CSS-17 in shell.css & window-glass.css.
  assert.match(snippet,/\.modal:not\(\.mod-settings\) \{\s*border: var\(--modal-border-width, 1px\) solid var\(--ds-glass-edge\);/);
  assert.match(snippet,/\.modal \{border-radius: var\(--modal-radius, var\(--ds-radius-card\)\);\}/);
  assert.match(snippet,/body\.is-mobile \.modal\.mod-community-modal \{background: var\(--settings-background\);\}/);
  assert.match(snippet,/body\.is-phone \.modal\.mod-settings \.vertical-tab-header \{border-inline-end: 0;\}/);
  assert.doesNotMatch(snippet,/,\s*\.workspace-tab-header\.is-active \{background: var\(--ds-surface-hover\);box-shadow: inset 0 0 0 1px var\(--ds-border\);\}/);

  // CSS-4 & CSS-5 in window-glass.css.
  assert.match(snippet,/\.mod-active \.document-search-container \{\s*background: var\(--ds-bg\) !important;/);
  assert.match(snippet,/button:not\(\.mod-cta,\.mod-warning,\.is-active,\[aria-pressed="true"\],\[aria-disabled="true"\],:disabled,:focus-visible\)/);
  assert.match(snippet,/\.modal\.mod-settings \{\s*background: var\(--settings-background\) !important;/);

  // CSS-3, CSS-6, CSS-8, CSS-9, CSS-10, CSS-11a, CSS-13, CSS-14, CSS-15.
  assert.match(plugin,/\.aw-figure-bar \{[^}]*direction:ltr;/);
  assert.match(plugin,/body\.mod-rtl button\.aw-figure-option svg\.svg-icon \{transform:none;\}/);
  assert.match(plugin,/\.aw-view \.aw-kpi-glow \{[^}]*inset-inline-end: -60px;/);
  assert.match(plugin,/\.aw-lib-stage-counter \{[^}]*background: rgba\(16,24,40,\.72\);/);
  assert.match(snippet,/body\.theme-dark button\.mod-destructive\.mod-cta \{\s*--text-color: var\(--ds-on-accent\);\s*color: var\(--ds-on-accent\);/);
  assert.match(snippet,/@media \(hover: hover\) \{\s*button\.mod-cta:not\(\.mod-destructive\):hover \{background: var\(--ds-accent-hover\);\}/);
  assert.match(snippet,/--code-tag: rgb\(var\(--ds-tone-5\)\);/);
  assert.match(snippet,/:nth-last-of-type\(2\):has\(\+ p > :is\(\.image-embed,img\) ~ :is\(\.image-embed,img\) ~ :is\(\.image-embed,img\)\)/);
  assert.match(plugin,/\.aw-lib \.aw-lib-star:not\(\.is-on\) \{color: GrayText;/);
  assert.match(plugin,/\.aw-lib-modal button\.aw-lib-inspect-star\.is-on \{color: HighlightText;border: 1px solid Highlight;background: Highlight;/);
  assert.match(plugin,/@media print \{[\s\S]*?\.aw-annot-c-rainbow \.aw-annot-text,[\s\S]*?background-clip: border-box;/);
});
