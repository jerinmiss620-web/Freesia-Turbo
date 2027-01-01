/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-5471EB6D781730 */
// One conservative parser shared by display, prompt and the archive. Offsets
// reference the untouched chat string; the index does not cache rendered DOM.
const NAME = /^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u;
// Only literal code/script containers are protected: details and ordinary
// custom/HTML tags are valid explicit capture choices.
const PROTECTED = new Set(['script','style','pre','code','textarea']);
export const DEFAULT_STORY_TAGS = ['sidestory'];
export function normalizeStoryTags(input) {
  const source = (Array.isArray(input) ? input : [input]).map(v=>String(v??'')).join("\n")
    .replace(/＜/g,'<').replace(/＞/g,'>').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>');
  const accepted = [], rejected = [];
  // Preserve pasted opening tags (including attributes) as one input item.
  // Both commas and newlines work, plus punctuation used by Chinese IMEs.
  const parts=source.split(/[,，、;；|\r\n]+/u).flatMap(line=>{
    const path=line.trim().split(/\s*>\s*/u);
    if(path.length>=2&&path.length<=4&&path.every(n=>NAME.test(n)))return [path.map(n=>n.toLowerCase()).join(" > ")];
    return line.match(/<[^<>\r\n]*>|[^\s,，、;；|<>`]+/gu)||[];
  });
  for (const p of parts) {
    if(p.includes(" > ")){
      const path=p.split(" > ");
      if(path.every(n=>NAME.test(n)&&!PROTECTED.has(n))){if(!accepted.includes(p)){if(accepted.length<32)accepted.push(p);else rejected.push(p);}continue;}
      rejected.push(p);continue;
    }
    const literal=p.startsWith('<')?tagAt(p,0):null;
    const name=(literal&&literal.end===p.length?literal.name:p.trim().replace(/^<\/?|\/?\s*>$/g,'').toLowerCase());
    if (!name) continue;
    if (!NAME.test(name) || PROTECTED.has(name)) { rejected.push(name); continue; }
    if (!accepted.includes(name)) {
      if (accepted.length < 32) accepted.push(name); else rejected.push(name);
    }
  }
  return {tags:accepted,rejected:[...new Set(rejected)]};
}
export const storyLeafTags=tags=>[...new Set(tags.map(t=>t.split(" > ").at(-1)))];
const storyPaths=tags=>tags.map(t=>t.split(" > "));
const VOID=new Set("source track img area embed input param link meta base col wbr br hr".split(" "));
// Recognise only exact, empty-replacement, whole-container deletion rules.
// Never execute arbitrary preset regexes during archive indexing.
export function wholeStoryDeletionRule(rule){
  if(!rule||rule.disabled||!Array.isArray(rule.placement)||!rule.placement.includes(2)||
      (!rule.promptOnly&&!rule.markdownOnly)||typeof rule.replaceString!=="string"||rule.replaceString.trim()!==""||
      Number(rule.substituteRegex??0)!==0||rule.trimStrings?.length||
      (rule.minDepth!=null&&Number(rule.minDepth)!==0)||(rule.maxDepth!=null&&rule.maxDepth!==""))return null;
  const source=String(rule.findRegex||"");
  if(!source.startsWith("/"))return null;
  const last=source.lastIndexOf("/"),flags=source.slice(last+1);
  if(last<2||!/^[gisu]*$/.test(flags)||new Set(flags).size!==flags.length)return null;
  let body=source.slice(1,last).replace(/\\\//g,"/");
  if(body.startsWith("\\s*"))body=body.slice(3);
  if(body.endsWith("\\s*"))body=body.slice(0,-3);
  const first=/^<([\p{L}_][\p{L}\p{N}_-]{0,63})/u.exec(body);
  if(!first)return null;
  const tag=first[1],close="</"+tag+">";
  if(!body.endsWith(close))return null;
  const middle=body.slice(first[0].length,-close.length),prefixes=[">","\\b[^>]*>","(?:\\s[^>]*)?>"];
  for(const prefix of prefixes){
    if(!middle.startsWith(prefix))continue;
    const content=middle.slice(prefix.length);
    if(content!=="[\\s\\S]*?"&&content!=="[\\d\\D]*?"&&!(content===".*?"&&flags.includes("s")))continue;
    return {tag,flags,attributes:prefix!==">"};
  }
  return null;
}
function mergeRanges(ranges){
  const out=[];
  for(const r of ranges.sort((a,b)=>a.start-b.start||b.end-a.end)){
    const last=out.at(-1);
    if(last&&r.start<=last.end)last.end=Math.max(last.end,r.end);else out.push({start:r.start,end:r.end});
  }return out;
}
export function createStoryExclusionPlan({rules=[],captureTags=[],manualTags=[]}={}){
  const manual=normalizeStoryTags(manualTags).tags.filter(t=>!t.includes(" > ")), captured=new Set(captureTags);
  const rulesByKey=new Map();
  for(const rule of rules){
    const hit=wholeStoryDeletionRule(rule);
    // A user may deliberately hide the story's own tag but archive it. Only
    // implicitly exclude other outer containers, never the chosen story tag.
    if(hit&&!captured.has(hit.tag.toLowerCase()))rulesByKey.set(JSON.stringify(hit),hit);
  }
  const recognized=[...rulesByKey.values()],autoTags=[...new Set(recognized.map(r=>r.tag.toLowerCase()))];
  const compiled=recognized.map(r=>{
    const f="g"+(r.flags.includes("i")?"i":"")+(r.flags.includes("u")?"u":"");
    return {...r,open:new RegExp("<"+r.tag+(r.attributes?"(?=[\\s>])":">"),f),close:new RegExp("</"+r.tag+">",f)};
  });
  const key=JSON.stringify([manual,[...rulesByKey.keys()].sort()]);
  function ranges(raw){
    if(typeof raw!=="string"||!raw.includes("<"))return [];
    const out=manual.length?parseStoryRanges(raw,manual).ranges.map(r=>({start:r.start,end:r.end})):[];
    for(const r of compiled){
      r.open.lastIndex=0;r.close.lastIndex=0;
      let match;
      while((match=r.open.exec(raw))){
        const start=match.index;let end=r.open.lastIndex;
        if(r.attributes){const gt=raw.indexOf(">",end);if(gt<0)break;end=gt+1;}
        r.close.lastIndex=end;const finish=r.close.exec(raw);
        // No repeated search for a missing closing tag, even with thousands of
        // open tags. Exact simple regex's lazy closing delimiter semantics.
        if(!finish)break;
        out.push({start,end:r.close.lastIndex});
        if(!r.flags.includes("g"))break;
        r.open.lastIndex=r.close.lastIndex;
      }
    }
    return out.length?mergeRanges(out):out;
  }
  return {key,manualTags:manual,autoTags,ranges};
}
export function sliceStoryText(raw,start,end,excluded=[]){
  if(!excluded.length)return raw.slice(start,end);
  let cursor=start;const out=[];
  for(const r of excluded){
    if(r.end<=cursor||r.start>=end)continue;
    out.push(raw.slice(cursor,Math.max(cursor,r.start)));
    cursor=Math.min(end,Math.max(cursor,r.end));
  }
  out.push(raw.slice(cursor,end));return out.join("");
}
export function buildNativeStoryPattern(tags,excludedTags=[],kind="display"){
  const flat=tags.filter(t=>NAME.test(t)),scoped=tags.some(t=>t.includes(" > ")),soloPath=tags.length===1&&scoped?tags[0].split(" > "):null;
  const names=flat.join("|")||(soloPath?.at(-1)||""),mark="(?!)freesia_turbo_sidestory_"+kind+"_v2";
  if(!names)return {findRegex:"/"+mark+"/g",replaceString:"",scoped};
  const opening="(?=[\\s>])(?![^<>]*\\/\\s*>)(?:[^<>\"']|\"[^\"\\r\\n]*\"|'[^'\\r\\n]*')*?>";
  const simpleOpen="<(?:"+names+")"+opening;
  const atom="(?:[^<]|<(?!/?(?:"+names+")(?=[\\s/>])))";
  // First alternative preserves fenced/inline code, comments, literal HTML code,
  // and explicitly excluded parents. No user-supplied regex is interpolated.
  const escapedTick="\x60";
  const protections=[
    "(?:^|\\n)[ \\t]{0,3}(?:>[ \\t]?)*"+escapedTick+"{3,}[^\\r\\n]*\\r?\\n[\\s\\S]*?(?:\\r?\\n[ \\t]{0,3}"+escapedTick+"{3,}[ \\t]*(?=\\r?\\n|$)|$(?![\\s\\S]))",
    "(?:^|\\n)[ \\t]{0,3}(?:>[ \\t]?)*~{3,}[^\\r\\n]*\\r?\\n[\\s\\S]*?(?:\\r?\\n[ \\t]{0,3}~{3,}[ \\t]*(?=\\r?\\n|$)|$(?![\\s\\S]))",
    escapedTick+"[^"+escapedTick+"\\r\\n]*"+escapedTick,
    "<!--[\\s\\S]*?(?:-->|$(?![\\s\\S]))",
    "\\\\<[^>]*>",
    ...[...new Set(["pre","code","script","style","textarea",...excludedTags.filter(t=>NAME.test(t))])].map(t=>"<"+t+"(?=[\\s>])[^>]*>[\\s\\S]*?(?:</"+t+"\\s*>|$(?![\\s\\S]))")
  ];
  // Bounded native compatibility matcher, with exact matching closing tags.
  // A deeply nested or malformed block is preserved rather than deleting normal
  // text. The enhanced provider uses the unlimited structural parser instead.
  const depth=4;
  function block(level){
    const name="ft"+level;
    return "<(?<"+name+">"+names+")"+opening+"(?:"+atom+(level<depth?"|"+block(level+1):"")+")*</\\k<"+name+">\\s*>";
  }
  const parents=soloPath?.slice(0,-1)||[];
  const rootOpen=parents.length?"<"+parents[0]+opening:simpleOpen;
  const valid=parents.length?parents.map(t=>"<"+t+opening+"\\s*").join("")+"(?:"+block(1)+"\\s*)+"+parents.slice().reverse().map(t=>"</"+t+">\\s*").join("").replace(/\\s\*$/,""):block(1);
  const keepTail=parents.length?rootOpen+"[\\s\\S]*?(?:</"+parents[0]+">|$(?![\\s\\S]))":simpleOpen+"[\\s\\S]*$(?![\\s\\S])";
  const source="("+protections.join("|")+")|"+valid+"|("+keepTail+")|"+mark;
  return {findRegex:"/"+source+"/gimu",replaceString:"$1$"+(depth+2),scoped};
}
// Radar can recover saved rules before the reader has initialized. A name,
// rule ID or marker alone never authenticates the generated expression.
export function identifyNativeStoryPattern(findRegex) {
  if (typeof findRegex !== "string" || findRegex.length > 64000) return null;
  const kind = /\(\?!\)freesia_turbo_sidestory_(display|prompt)_v2\/gimu$/.exec(findRegex)?.[1];
  if (!kind) return null;
  const first = /<\(\?<ft1>([^)]+)\)/u.exec(findRegex);
  if (!first) return null;
  const names = first[1].split("|");
  if (names.length > 32 || !names.every(n => NAME.test(n) && !PROTECTED.has(n)) ||
      new Set(names.map(n => n.toUpperCase())).size !== names.length) return null;
  const excluded = [], parents = [];
  // Before ft1, protected containers use [^>]* and path parents use the
  // quote-aware opening matcher. Rebuild and check the entire pattern below.
  for (const m of findRegex.slice(0, first.index).matchAll(/<([\p{L}\p{N}_-]{1,64})\(\?=\[\\s>\]\)(\[\^>\]\*>)?/gu)) {
    (m[2] ? excluded : parents).push(m[1]);
  }
  if (parents.length > 3 || (parents.length && names.length !== 1)) return null;
  const tags = parents.length ? [[...parents, names[0]].join(" > ")] : names;
  if (buildNativeStoryPattern(tags, excluded, kind).findRegex !== findRegex) return null;
  return { names, parents };
}
function escaped(s,i) {
  let n=0; while(i>0 && s[--i]==='\\') n++; return n%2===1;
}
function tagAt(s,i) {
  if(s[i]!=='<' || escaped(s,i)) return null;
  let p=i+1, close=false;
  if(s[p]==='/'){close=true;p++;}
  const start=p;
  while(p<s.length && /[\p{L}\p{N}_-]/u.test(s[p])) p++;
  const name=s.slice(start,p).toLowerCase();
  if(!name || (s[p]!== '>' && s[p]!=='/' && !/\s/u.test(s[p]||''))) return null;
  let quote='';
  for(;p<s.length&&p-i<4096;p++){
    const c=s[p];
    if(quote){if(c===quote && !escaped(s,p)) quote=''; else if(c==='\n' || c==='\r') return null; continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='<') return null;
    if(c==='>')return {name,close,start:i,end:p+1,self:/\/\s*$/.test(s.slice(i+1,p))};
    if(close&&!/\s/u.test(c))return null;
  }
  return null;
}
// Precompute backtick pairs by run length in a single backward-free pass.
// The main scan then ignores matched inline code and line-start fences.
function backtickPairs(s,excluded=[]) {
  const pairs=new Map(), pending=new Map();let x=0;
  for(let i=0;i<s.length;){
    const at=s.indexOf('`',i);if(at<0)break;
    while(excluded[x]?.end<=at)x++;if(excluded[x]?.start<=at){i=excluded[x].end;continue;}
    let end=at+1;while(s[end]==='`')end++;
    if(!escaped(s,at)){const len=end-at; if(pending.has(len)){pairs.set(pending.get(len),end);pending.delete(len);}else pending.set(len,at);}
    i=end;
  }
  return pairs;
}
function fenceAt(s,i) {
  if(i!==0&&s[i-1]!=='\n') return null;
  const m=/^[ \t]{0,3}(?:>[ \t]?)*(\x60{3,}|~{3,})([^\r\n]*)/.exec(s.slice(i, Math.min(s.length,i+256)));
  return m ? {ch:m[1][0],len:m[1].length} : null;
}
function skipFence(s,i,fence){
  let p=s.indexOf('\n',i);if(p<0)return s.length;
  for(p++;p<s.length;){
    const e=s.indexOf('\n',p),end=e<0?s.length:e;
    const line=s.slice(p,end).replace(/^[ \t]{0,3}(?:>[ \t]?)+/,"").trim();
    if(line.length>=fence.len && line[0]===fence.ch && [...line].every(c=>c===fence.ch))return e<0?s.length:e+1;
    if(e<0)return s.length;p=e+1;
  }return s.length;
}
function* tokens(s,excluded=[]) {
  const pairs=s.includes('`')?backtickPairs(s,excluded):new Map();let x=0;
  const raw=new Set(['script','style','pre','code','textarea']);
  for(let i=0;i<s.length;){
    if(excluded.length){while(excluded[x]?.end<=i)x++;if(excluded[x]?.start<=i){i=excluded[x].end;continue;}}
    const c=s[i];
    if((i===0||s[i-1]==='\n')&&(c===' '||c==='\t'||c==='`'||c==='~'||c==='>')){
      const f=fenceAt(s,i);if(f){i=skipFence(s,i,f);continue;}
      const before=i===0?"":s.slice(Math.max(0,s.lastIndexOf("\n",i-2)+1),i-1).trim();
      if(!before&&(s.startsWith("    ",i)||c==="\t")){
        let p=i;
        for(;;){const e=s.indexOf("\n",p);if(e<0){p=s.length;break;}p=e+1;if(!s.startsWith("    ",p)&&s[p]!=="\t")break;}
        i=p;continue;
      }
    }
    if(c==='`'&&pairs.has(i)){i=pairs.get(i);continue;}
    if(c!=='<'){i++;continue;}
    if(s.startsWith('<!--',i)){const e=s.indexOf('-->',i+4);i=e<0?s.length:e+3;continue;}
    const t=tagAt(s,i);if(!t){i++;continue;}
    i=t.end;
    if(raw.has(t.name)&&!t.close&&!t.self){
      // A signifier inside HTML code/JS/CSS is not a story tag.
      const re=new RegExp('</'+t.name+'\\s*>','ig');re.lastIndex=i;const end=re.exec(s);
      i=end?re.lastIndex:s.length;continue;
    }
    yield t;
  }
}
export function parseStoryRanges(text,tags,{excluded=[]}={}) {
  const s=typeof text==='string'?text:'';
  if(!s.includes('<')||!tags?.length)return {ranges:[],unfinished:null,malformed:false};
  const paths=storyPaths(tags),allowed=new Set(storyLeafTags(tags)),flat=new Set(paths.filter(p=>p.length===1).map(p=>p[0])),scoped=paths.filter(p=>p.length>1);
  const stack=[],ranges=[],ancestors=[];
  let malformed=false, bad=false;
  for(const t of tokens(s,excluded)){
    let matches=flat.has(t.name),selector=t.name;
    if(scoped.length&&!t.self){
      if(!t.close){
        if(allowed.has(t.name)&&!matches){const path=scoped.find(path=>path.at(-1)===t.name&&path.slice(0,-1).every((name,i)=>ancestors[ancestors.length-path.length+1+i]===name));if(path){matches=true;selector=path.join(" > ");}}
        if(!VOID.has(t.name))ancestors.push(t.name);
      }else{
        const last=ancestors.lastIndexOf(t.name);if(stack.length&&last>=0&&t.name!==stack.at(-1).name&&stack[0].selector?.split(" > ").slice(0,-1).includes(t.name)){malformed=true;bad=true;}if(last>=0)ancestors.length=last;
      }
    }
    if(!allowed.has(t.name)||t.self)continue;
    if(!t.close){if(matches||stack.length)stack.push({...t,selector});continue;}
    if(!stack.length)continue;
    if(stack.at(-1).name!==t.name){malformed=true;bad=true;continue;}
    const open=stack.pop();
    if(!stack.length){
      if(!bad)ranges.push({tag:open.name,...(open.selector!==open.name?{selector:open.selector}:{}),start:open.start,bodyStart:open.end,bodyEnd:t.start,end:t.end});
      bad=false;
    }
  }
  // An unfinished/mismatched final response is never removed. A confirmed
  // active preview may hide the open tail temporarily, never from the prompt.
  return {ranges,unfinished:stack.length&&!bad?stack[0].start:null,malformed:malformed||stack.length>0};
}
export function stripStoryRanges(text, parsed, {preview=false}={}) {
  if(typeof text!=='string')return text;
  const ranges=parsed.ranges;
  if(!ranges.length && !(preview&&parsed.unfinished!==null))return text;
  const out=[];let cursor=0;
  for(const r of ranges){out.push(text.slice(cursor,r.start));cursor=r.end;}
  out.push(text.slice(cursor, preview&&parsed.unfinished!==null ? parsed.unfinished:text.length));
  return out.join('');
}
export function splitStoryParts(text,range,excluded=[]){
  const body=text.slice(range.bodyStart,range.bodyEnd);
  const relative=excluded.filter(r=>r.end>range.bodyStart&&r.start<range.bodyEnd).map(r=>({start:Math.max(0,r.start-range.bodyStart),end:Math.min(body.length,r.end-range.bodyStart)}));
  const details=parseStoryRanges(body,['details'],{excluded:relative});
  if(details.malformed||details.ranges.length<=1)return [{start:range.bodyStart,end:range.bodyEnd}];
  // Prefix attaches to the first part; gaps attach to the preceding part;
  // suffix to the last. Concatenation is byte-for-byte the original body.
  // Reading includes the interludes, but deleting one play must leave them alone.
  return details.ranges.map((r,i)=>({detailStart:range.bodyStart+r.start,detailEnd:range.bodyStart+r.end,start:range.bodyStart+(i===0?0:r.start),end:range.bodyStart+(details.ranges[i+1]?.start??body.length)}));
}
function titleFor(raw){
  const m=/<summary\b[^>]*>([\s\S]{0,500}?)<\/summary\s*>|<h[1-6]\b[^>]*>([\s\S]{0,500}?)<\/h[1-6]\s*>|^\s*#{1,6}\s+([^\r\n]{1,160})/im.exec(raw.slice(0,3000));
  return (m?.[1]||m?.[2]||m?.[3]||'').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim().slice(0,100);
}
export function isStoryMessage(message){
  if(!message||message.is_user||typeof message.mes!=="string")return false;
  return !message.is_system||Boolean(message.name&&!/^(?:SillyTavern System|system)$/i.test(message.name)&&!message.extra?.type&&!message.extra?.uses_system_ui&&!message.extra?.tool_invocations);
}
export function indexMessage(message,tags,plan){
  if(!isStoryMessage(message))return {parts:[],malformed:false};
  const raw=message.mes, excluded=plan?.ranges(raw)||[], parsed=parseStoryRanges(raw,tags,{excluded}), parts=[];
  for(const range of parsed.ranges){
    for(const part of range.tag==="details"?[{start:range.bodyStart,end:range.bodyEnd}]:splitStoryParts(raw,range,excluded)){
      parts.push({...part,tag:range.selector||range.tag,outerStart:range.start,outerEnd:range.end,bodyStart:range.bodyStart,bodyEnd:range.bodyEnd,excluded:excluded.filter(r=>r.end>range.start&&r.start<range.end),title:titleFor(sliceStoryText(raw,part.start,Math.min(part.end,part.start+3000),excluded))});
    }
  }
  return {parts,malformed:parsed.malformed,excludedCount:excluded.length};
}
// Index only on demand, by identity + exact string/swipe. Closed reader does
// not walk chat or keep a second copy of all texts.
export function createStoryIndex(tags,plan){
  let cache=new WeakMap(), scans=0;
  const get=message=>{
    if(!message||typeof message!=='object')return {parts:[],malformed:false};
    const hit=cache.get(message);
    if(hit&&hit.raw===message.mes&&hit.swipe===message.swipe_id&&hit.user===message.is_user&&hit.system===message.is_system&&hit.eligible===isStoryMessage(message))return hit.value;
    scans++;const value=indexMessage(message,tags,plan);
    cache.set(message,{raw:message.mes,swipe:message.swipe_id,user:message.is_user,system:message.is_system,eligible:isStoryMessage(message),value});
    return value;
  };
  return {get, clear(){cache=new WeakMap();}, stats(){return {scans};}};
}
