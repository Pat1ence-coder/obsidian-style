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
