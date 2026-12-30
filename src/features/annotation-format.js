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
