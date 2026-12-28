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
  const parts = source.match(/<[^<>\r\n]*>|[^\s,，、;；|<>`]+/gu)||[];
  for (const p of parts) {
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
  const manual=normalizeStoryTags(manualTags).tags, captured=new Set(captureTags);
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
  const allowed=new Set(tags), stack=[], ranges=[];
  let malformed=false, bad=false;
  for(const t of tokens(s,excluded)){
    if(!allowed.has(t.name)||t.self)continue;
    if(!t.close){stack.push(t);continue;}
    if(!stack.length)continue;
    if(stack.at(-1).name!==t.name){malformed=true;bad=true;continue;}
    const open=stack.pop();
    if(!stack.length){
      if(!bad)ranges.push({tag:open.name,start:open.start,bodyStart:open.end,bodyEnd:t.start,end:t.end});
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
  return details.ranges.map((r,i)=>({start:range.bodyStart+(i===0?0:r.start),end:range.bodyStart+(details.ranges[i+1]?.start??body.length)}));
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
      parts.push({...part,tag:range.tag,outerStart:range.start,outerEnd:range.end,bodyStart:range.bodyStart,bodyEnd:range.bodyEnd,excluded:excluded.filter(r=>r.end>range.start&&r.start<range.end),title:titleFor(sliceStoryText(raw,part.start,Math.min(part.end,part.start+3000),excluded))});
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
