/*! Freesia Turbo · Copyright (c) 2026 小松鼠 & Gemini · All Rights Reserved · FT-215B8ED69B9979 */
// Only the original message and its active swipe are edited, never rendered HTML.
import {indexMessage,isStoryMessage} from "./sidestory-parser.js";

function characterStory(message){
  return isStoryMessage(message)&&!["user","tool","system"].includes(message.role)
    && !/^(?:SillyTavern System|system)$/i.test(message.name)
    && !message.extra?.type && !message.extra?.uses_system_ui && !message.extra?.tool_invocations
    && !message.extra?.isSmallSys && !message.tool_calls;
}
function matchesVisibility(message,hidden){
  return hidden===true ? message?.is_system===true :
    hidden===false && (message?.is_system===false || message?.is_system==null);
}
export function hiddenStory(message){
  return message?.is_system===true && characterStory(message);
}
const stale="聊天、隐藏状态或篇目已变化，请重新选择。";
const fail=message=>{throw new Error(message);};
const chatId=c=>c?.getCurrentChatId?.()||c?.chatId;
const generating=source=>typeof source.isGenerating==="function"?source.isGenerating():source.isGenerating;
const activeSlot=m=>m.swipe_id??(m.swipes?.length===1?0:undefined);

function removeParts(message,chosen,tags,plan){
  const parsed=indexMessage(message,tags,plan);
  if(parsed.malformed)fail("该楼有未闭合或错位的标签，为保护正文，未执行删除。");
  const selected=new Set(), groups=new Map();
  for(const entry of chosen){
    const part=parsed.parts[entry.part-1];
    if(!part||selected.has(part)||["start","end","outerStart","outerEnd","tag","detailStart","detailEnd"].some(k=>part[k]!==entry[k]))fail(stale);
    selected.add(part);
  }
  for(const part of parsed.parts){
    if(!groups.has(part.outerStart))groups.set(part.outerStart,[]);
    groups.get(part.outerStart).push(part);
  }
  const spans=[];
  for(const group of groups.values()){
    const picked=group.filter(p=>selected.has(p));
    if(!picked.length)continue;
    const first=group[0];
    // A complete wrapper belongs to the chosen stories only if all its parts
    // were selected. Never delete a branch that was excluded from the reader.
    if(picked.length===group.length)spans.push([first.outerStart,first.outerEnd,first.excluded]);
    else for(const p of picked)spans.push([p.detailStart,p.detailEnd,p.excluded]);
  }
  const raw=message.mes,out=[];
  let cursor=0;
  for(const [start,end,excluded] of spans){
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<cursor||end<=start||end>raw.length)fail(stale);
    if(excluded.some(r=>r.end>start&&r.start<end))fail("所选篇目内含已排除的内容，无法安全删除，请取消勾选该篇。");
    out.push(raw.slice(cursor,start));cursor=end;
  }
  out.push(raw.slice(cursor));
  return out.join("");
}

export async function deleteStories(entries,{context,host,doc,authorized,tags,plan}){
  if(!entries?.length)fail("请先选择篇目。");
  const initial=context(),key=chatId(initial),chat=initial?.chat,length=chat?.length;
  if(!key||!Array.isArray(chat)||!length||typeof initial.saveChat!=="function")fail("未找到可保存的当前聊天。");
  const group=initial.groupId,character=initial.characterId;
  const same=c=>chatId(c)===key&&c?.groupId===group&&c?.characterId===character&&c?.chat===chat&&chat.length===length;
  function current(){
    const c=context();
    if(!authorized()||!same(c)||(host.chat&&host.chat!==chat))fail(stale);
    if(generating(host)||generating(c)||host.isChatSaving||host.isChatLoading||host.chatLoadFailed||host.is_send_press||
      c.streamingProcessor||(host.swipeState&&host.swipeState!=="none")||
      doc?.querySelector("#chat .edit_textarea, #chat .reasoning_edit_textarea, #chat .mes_edit_done.active"))
      fail("请结束生成或编辑，并等待酒馆保存完成后再删除。");
    return c;
  }
  current();
  const rows=new Map();
  for(const entry of entries){
    const id=entry.floor,m=chat[id];
    if(!Number.isInteger(id)||m!==entry.owner||!characterStory(m)||!matchesVisibility(m,entry.hidden)||m.mes!==entry.rawRef||m.swipe_id!==entry.swipe)fail(stale);
    if(!rows.has(id))rows.set(id,{id,m,hidden:entry.hidden,raw:m.mes,swipe:m.swipe_id,chosen:[]});
    rows.get(id).chosen.push(entry);
  }
  function check(row){
    const {m,id,raw,swipe}=row;
    if(chat[id]!==m||!characterStory(m)||!matchesVisibility(m,row.hidden)||m.mes!==raw||m.swipe_id!==swipe||Object.isFrozen(m))fail(stale);
  }
  for(const row of rows.values()){
    if(!row.m.tt_swipe_cold)continue;
    current();check(row);
    if(!await host.hydrateChatMessageSwipes?.(row.id))fail("未能读取 TT 的历史版本，未删除任何内容。");
  }
  const c=current();
  for(const row of rows.values()){
    check(row);
    const {m,raw}=row,slot=activeSlot(m);
    if(m.tt_swipe_cold||(m.swipes!=null&&!Array.isArray(m.swipes))||
       (m.swipes?.length&&(!Number.isInteger(slot)||slot<0||slot>=m.swipes.length||m.swipes[slot]!==raw)))fail(stale);
    row.before=m.swipes;
    row.slot=slot;
    row.after=removeParts(m,row.chosen,tags,plan);
    if(m.swipes?.length){row.updated=m.swipes.slice();row.updated[slot]=row.after;}
  }
  // No async boundary between the batch validation, write and single save.
  const meta=c.chatMetadata,tainted=meta?.tainted;
  try{
    for(const {m,updated,after} of rows.values()){
      if(updated)m.swipes=updated;
      m.mes=after;
    }
    if(meta&&!Object.isFrozen(meta))meta.tainted=true;
    if(await c.saveChat()===false)fail("保存失败");
    // Some ST hosts resolve saveChat even on errors. Check the saved file when supported.
    if(!host.hydrateChatMessageSwipes&&host.getChatsFromFiles&&same(context())){
      const files=await host.getChatsFromFiles([{file_name:key}],!!group);
      const data=files?.[key],offset=group&&data?.[0]&&Object.hasOwn(data[0],"chat_metadata")?1:0;
      if(!Array.isArray(data)||data.length!==length+offset)fail(stale);
      for(const {id,hidden,after,slot,updated} of rows.values()){
        const saved=data[id+offset];
        if(saved?.mes!==after||!matchesVisibility(saved,hidden)||(updated&&
          (saved.swipes?.length!==updated.length||saved.swipes[slot]!==after)))fail(stale);
      }
    }
  }catch{
    for(const {m,swipe,updated,before,after,raw} of rows.values()){
      if(m.swipe_id!==swipe)continue;
      if(m.mes===after)m.mes=raw;
      if(updated&&m.swipes===updated)m.swipes=before;
    }
    if(meta&&!Object.isFrozen(meta)&&meta.tainted===true){
      if(tainted===undefined)delete meta.tainted;else meta.tainted=tainted;
    }
    fail("保存未确认，已尝试撤回本次内存改动。请重新打开聊天核对，勿重复删除。");
  }
  // Refresh only mounted, unchanged rows. Keep hidden status and floor numbering.
  if(same(context())&&typeof c.updateMessageBlock==="function"){
    for(const el of doc?.querySelectorAll('#chat .mes[mesid]')||[]){
      const row=rows.get(Number(el.getAttribute("mesid")));
      if(row&&chat[row.id]===row.m&&row.m.mes===row.after&&same(context())){
        try{await c.updateMessageBlock(row.id,row.m);}catch{/* next mount reads the saved data */}
      }
    }
  }
  return rows.size;
}
