import test from "node:test";
import assert from "node:assert/strict";
import {createStoryExclusionPlan,indexMessage} from "../modules/sidestory-parser.js";
import {deleteStories,hiddenStory} from "../modules/sidestory-deletion.js";

const tags=["番外","section > details"];
const part=t=>"<details><summary>"+t+"</summary>内容</details>";
const wrap=t=>"<番外>"+t+"</番外>";
function fixture(...raws){
  const chat=raws.map(mes=>({name:"角色",mes,is_system:true,swipe_id:1,swipes:["另一版",mes],swipe_info:[{},{}]}));
  const c={chat,chatId:"demo",characterId:2,chatMetadata:{},saves:0,async saveChat(){this.saves++;this.disk=structuredClone(chat);}};
  const plan=createStoryExclusionPlan({captureTags:tags,manualTags:["branches"]});
  const host={chat,getChatsFromFiles:()=>({demo:c.disk})};
  const opts={host,tags,plan,context:()=>c,authorized:()=>true};
  const entries=chat.flatMap((m,floor)=>indexMessage(m,tags,plan).parts.map((p,i)=>({...p,part:i+1,floor,hidden:true,swipe:m.swipe_id,rawRef:m.mes,owner:m})));
  return {chat,c,entries,opts,host,run:(list=entries)=>deleteStories(list,opts)};
}

test("remove only the selected detail, preserve interludes, hidden flag and other swipes",async()=>{
  const a=part("同名"),b=part("同名");
  const {c,chat,entries,run}=fixture("原文"+wrap("引言"+a+"补充"+b+"结语")+"结尾");
  const info=chat[0].swipe_info;
  await run([entries[0]]);
  assert.equal(chat[0].mes,"原文"+wrap("引言补充"+b+"结语")+"结尾");
  assert.equal(chat[0].swipe_info,info);
  assert.deepEqual(chat[0].swipes,["另一版",chat[0].mes]);
  assert.equal(chat[0].is_system,true);
  assert.deepEqual(c.disk,chat);assert.equal(c.saves,1);
});
test("one save for a cross-floor batch, full wrapper cleanup, untouched code and nested labels",async()=>{
  const code="`<番外>代码</番外>`";
  const {c,chat,entries,run}=fixture(code+wrap(part("A")+part("B"))+"保留"+wrap("C"),"文<section>"+part("D")+"</section>尾");
  assert.equal(await run([entries[3],entries[1],entries[0]]),2);
  assert.equal(c.saves,1);assert.equal(c.disk.length,2);
  assert.equal(chat[0].mes,code+"保留"+wrap("C"));assert.equal(chat[1].mes,"文<section></section>尾");
});
test("hidden means hidden character text, not user, system, tool or visible text",()=>{
  const {chat:[m]}=fixture(wrap("A"));
  assert.ok(hiddenStory(m));
  for(const override of [{is_user:true},{name:"system"},{role:"tool"},{extra:{type:"narrator"}},{extra:{isSmallSys:true}},{is_system:false}]){
    assert.equal(hiddenStory({...m,...override}),false);
  }
});
test("stale targets or changed settings never write a partial batch",async()=>{
  for(const mutate of [
    f=>f.chat[1].mes+="x",f=>f.chat[1].swipe_id=0,f=>f.chat[1].swipes[1]="过时",
    f=>f.chat[1].is_system=false,f=>f.chat[1]={...f.chat[1]},f=>f.opts.authorized=()=>false,
    f=>f.host.isChatSaving=true,f=>f.c.isGenerating=true,f=>f.host.isGenerating=true,f=>f.host.isGenerating=()=>true,f=>f.entries[1].end++,
    f=>f.opts.tags=["other"],f=>f.chat.reverse(),f=>f.chat[1].extra={uses_system_ui:true}
  ]){
    const f=fixture(wrap("1"),wrap("2"));mutate(f);
    const before=structuredClone(f.chat);
    await assert.rejects(f.run());assert.equal(f.c.saves,0);assert.deepEqual(f.chat,before);
  }
});
test("excluded content and broken tags fail closed",async()=>{
  for(const raw of [wrap("a<branches>protected</branches>"),wrap("a")+"<番外>b"]){
    const f=fixture(raw);await assert.rejects(f.run());assert.equal(f.c.saves,0);assert.equal(f.chat[0].mes,raw);
  }
});
test("failed or unverifiable save rolls back exactly, preserving a concurrent edit",async()=>{
  for(const kind of ["false","throw","mismatch","edited"]){
    const f=fixture(wrap("1"),wrap("2")),before=structuredClone(f.chat);
    f.c.saveChat=async()=>{if(kind==="false")return false;if(kind==="throw")throw Error();if(kind==="edited")f.chat[0].mes="并发更新";};
    await assert.rejects(f.run(),/保存未确认/);
    if(kind==="edited")before[0].mes="并发更新";
    assert.deepEqual(f.chat,before);assert.deepEqual(f.c.chatMetadata,{});
  }
});
test("cold TT swipes hydrate before save and a chat switch aborts",async()=>{
  for(const changed of [false,true]){
    const f=fixture("开头"+wrap("test")),m=f.chat[0];
    m.tt_swipe_cold=true;m.swipes[0]=null;
    f.host.hydrateChatMessageSwipes=async()=>{m.tt_swipe_cold=false;m.swipes[0]="冷版本";if(changed)f.c.chatId="other";return true;};
    if(changed){await assert.rejects(f.run());assert.equal(f.c.saves,0);}
    else{await f.run();assert.deepEqual(m.swipes,["冷版本","开头"]);}
  }
});
test("group chat header and messages with no swipe array",async()=>{
  const f=fixture("正文"+wrap("1"));f.c.groupId="team";
  delete f.chat[0].swipes;
  f.host.getChatsFromFiles=()=>({demo:[{chat_metadata:{}},...f.c.disk]});
  await f.run();assert.equal(f.chat[0].mes,"正文");assert.ok(!("swipes" in f.chat[0]));
});

test("mixed visible and hidden stories save together, including an absent is_system flag",async()=>{
  const f=fixture("正文"+wrap("一")+wrap("二"),wrap("三")+"尾",wrap("四")+"仍可见");
  delete f.chat[0].is_system;
  f.chat[2].is_system=false;
  for(const e of f.entries)e.hidden=e.floor===1;
  assert.equal(await f.run([f.entries[3],f.entries[2],f.entries[0]]),3);
  assert.equal(f.c.saves,1);
  assert.deepEqual(f.c.disk.map(m=>m.is_system),[undefined,true,false]);
  assert.deepEqual(f.c.disk.map(m=>m.mes),["正文"+wrap("二"),"尾","仍可见"]);
  for(const m of f.c.disk)assert.deepEqual(m.swipes,["另一版",m.mes]);
});

test("visible stories keep stale-state and system protections",async()=>{
  for(const patch of [{is_system:true},{role:"tool"},{name:"system"},{is_user:true},{extra:{type:"narrator"}},{mes:"修改过"}]){
    const f=fixture(wrap("旧篇"),wrap("新篇"));
    f.chat[1].is_system=false;
    f.entries[1].hidden=false;
    Object.assign(f.chat[1],patch);
    await assert.rejects(f.run());
    assert.equal(f.c.saves,0);assert.equal(f.chat[0].mes,wrap("旧篇"));
  }
});

test("a visible story unexpectedly hidden on disk fails verification",async()=>{
  const f=fixture(wrap("原篇"));
  f.chat[0].is_system=false;f.entries[0].hidden=false;
  f.host.getChatsFromFiles=()=>({demo:[{...f.c.disk[0],is_system:true}]});
  await assert.rejects(f.run(),/保存未确认/);
  assert.equal(f.chat[0].mes,wrap("原篇"));
});
