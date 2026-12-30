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
    if(line.startsWith('%%',i)){out+='  ';i+=2;state.obs=true;continue;}
    if(line.startsWith('<!--',i)){out+='    ';i+=4;state.html=true;continue;}
    out+=line[i++];
  }
  return out;
}

// Compute equal-length masked lines for lines[start+1..end], skipping comments, inline code
// and fenced code blocks so findBlock, setWidth and moveImage share one live-image view.
function scanBlockLines(lines, start, end){
  const masked=new Map(),commentState={obs:false,html:false};
  let fence=null;
  const from=Number.isInteger(start)?start+1:0;
  const to=Number.isInteger(end)?Math.min(end,lines.length-1):lines.length-1;
  for(let i=from;i<=to;i++){
    const raw=String(lines[i]||'');
    const body=raw.replace(/^\s*>\s?/,'');
    if(fence){
      if(new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body))fence=null;
      masked.set(i,' '.repeat(raw.length));
      continue;
    }
    if(!commentState.obs&&!commentState.html){
      const open=/^\s*(`{3,}|~{3,})(.*)$/.exec(body);
      if(open&&!(open[1][0]==='`'&&open[2].includes('`'))){
        fence={char:open[1][0],len:open[1].length};
        masked.set(i,' '.repeat(raw.length));
        continue;
      }
    }
    masked.set(i,maskVerbatim(raw,commentState));
  }
  return masked;
}

// Walk up to the callout header and down to its last quoted line.
function findBlock(lines, line) {
  if(line<0||line>=lines.length||(!QUOTED.test(lines[line])&&!HEADER.test(lines[line])))return null;
  let start=line;
  while(start>0&&!ANY_CALLOUT.test(lines[start])&&(QUOTED.test(lines[start-1])||ANY_CALLOUT.test(lines[start-1])))start--;
  const header=HEADER.exec(lines[start]);
  if(!header||header[2].toLowerCase()!=='figure')return null;
  let end=start;
  while(end+1<lines.length&&QUOTED.test(lines[end+1])&&!ANY_CALLOUT.test(lines[end+1]))end++;
  // Every live image, in render order, skipping inline code, comments and fenced code blocks.
  const images=[],masked=scanBlockLines(lines,start,end);
  for(let i=start+1;i<=end;i++)imagesIn(masked.get(i)).forEach((found,at)=>images.push({line:i,at,width:found.width}));
  return {start,end,prefix:header[1],meta:(header[3]||'').trim(),fold:header[4],caption:header[5],images};
}
function findBlocksInRange(lines, startLine, endLine) {
  const from=Math.max(0,startLine|0),to=Math.min(lines.length-1,endLine|0),blocks=[];
  let fence=null;
  for(let i=from;i<=to;i++){
    const clean=String(lines[i]||'').replace(/\r$/,'');
    const quotePrefix=/^(?:\s*>)*/.exec(clean)[0],quoteDepth=(quotePrefix.match(/>/g)||[]).length;
    const body=clean.slice(quotePrefix.length);
    if(fence){
      if(quoteDepth<fence.quotes)fence=null;
      else if(new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`).test(body)){fence=null;continue;}
      else continue;
    }
    const fenceBody=body.replace(/^(?:\s*(?:[-*+]|\d+[.)])\s+)+/,'');
    const open=/^\s*(`{3,}|~{3,})(.*)$/.exec(fenceBody);
    if(open&&!(open[1][0]==='`'&&open[2].includes('`'))){fence={char:open[1][0],len:open[1].length,quotes:quoteDepth};continue;}
    const header=HEADER.exec(lines[i]);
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
// Reorder images; captions, blank quoted lines and other content stay put. With one image per
// line the image lines move; when images share a line, the embeds trade places instead.
function moveImage(lines, block, from, to) {
  const images=block.images;
  const valid=i=>Number.isInteger(i)&&i>=0&&i<images.length;
  if(!valid(from)||!valid(to))throw Error('找不到要移动的图片。');
  const shared=new Set(images.map(image=>image.line)).size<images.length;
  const masked=shared?scanBlockLines(lines,block.start,block.end):null;
  const readText=image=>{
    const m=masked.get(image.line)??lines[image.line];
    const found=imagesIn(m)[image.at];
    if(!found)throw Error('找不到这张图片。');
    return lines[image.line].slice(found.index,found.index+found.text.length);
  };
  const order=images.map(image=>shared?readText(image):lines[image.line]);
  const [moved]=order.splice(from,1);order.splice(to,0,moved);
  const next=lines.slice();
  // From the last image back, so the positions of earlier images on a line stay valid.
  for(let i=images.length-1;i>=0;i--){
    const {line,at}=images[i];
    next[line]=shared?replaceImage(next[line],at,()=>order[i],masked.get(line)):order[i];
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
