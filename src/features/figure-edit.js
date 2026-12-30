'use strict';
// Line-level edits of a figure callout. Every function takes the note's lines and
// returns new lines; nothing here touches the DOM or the vault.
const {LAYOUT,isGroup,imagesIn,replaceWidth}=require('./figure-format');
const HEADER=/^(\s*(?:(?:[-*+]|\d+[.)])\s+)?>\s*)\[!(figure|table)(?:\|([^\]]*))?\]([+-]?)(.*)$/i;
const QUOTED=/^\s*>/;

// Walk up to the callout header and down to its last quoted line.
function findBlock(lines, line) {
  if(line<0||line>=lines.length||(!QUOTED.test(lines[line])&&!HEADER.test(lines[line])))return null;
  let start=line;
  while(start>0&&!HEADER.test(lines[start])&&(QUOTED.test(lines[start-1])||HEADER.test(lines[start-1])))start--;
  const header=HEADER.exec(lines[start]);
  if(!header||header[2].toLowerCase()!=='figure')return null;
  let end=start;
  while(end+1<lines.length&&QUOTED.test(lines[end+1])&&!HEADER.test(lines[end+1]))end++;
  // Every image, in the order they render: its line and its place on that line.
  const images=[];
  for(let i=start+1;i<=end;i++)imagesIn(lines[i]).forEach((found,at)=>images.push({line:i,at,width:found.width}));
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
    const open=/^\s*(`{3,}|~{3,})(.*)$/.exec(body);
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
  const next=lines.slice();
  next[image.line]=replaceImage(lines[image.line],image.at,found=>replaceWidth(found.text,width));
  return next;
}
// The line with its at-th image rewritten.
function replaceImage(text,at,rewrite){
  const found=imagesIn(text)[at];
  if(!found)throw Error('找不到这张图片。');
  return text.slice(0,found.index)+rewrite(found)+text.slice(found.index+found.text.length);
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
  const order=images.map(image=>shared?imagesIn(lines[image.line])[image.at].text:lines[image.line]);
  const [moved]=order.splice(from,1);order.splice(to,0,moved);
  const next=lines.slice();
  // From the last image back, so the positions of earlier images on a line stay valid.
  for(let i=images.length-1;i>=0;i--){
    const {line,at}=images[i];
    next[line]=shared?replaceImage(next[line],at,()=>order[i]):order[i];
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
