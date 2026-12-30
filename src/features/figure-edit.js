'use strict';
// Line-level edits of a figure callout. Every function takes the note's lines and
// returns new lines; nothing here touches the DOM or the vault.
const {LAYOUT,isGroup,imagesIn,replaceWidth}=require('./figure-format');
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
