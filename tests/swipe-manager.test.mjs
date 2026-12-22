import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFloors,preview,commit} from '../modules/swipe-manager.js';
import {createRegexPanelLite} from '../modules/regex-panel-lite.js';

function msg(i, extra={}) {
  return {name:'角色', is_user:false, is_system:i%2===1, mes:'keep'+i, swipe_id:1,
    swipes:['a'+i,'keep'+i,'b'+i], extra:{marker:i},
    swipe_info:[{extra:{}},{extra:{reasoning:'info'+i}},{extra:{}}],...extra};
}
function setup() {
  const c={chatId:'file',characterId:0,chatMetadata:{},chat:[0,1,2,3,4].map(i=>msg(i)),saves:0,
    async saveChat(){this.saves++;}};
  const host={chat:c.chat,swipeState:'none'};
  const env={context:()=>c,host,authorized:()=>true};
  const plan=(mode='hidden',ids)=>preview(c,host,null,mode,ids);
  return {c,host,env,plan};
}

test('floor inputs are 0-based, reject malformed/out-of-range and de-duplicate overlaps',()=>{
  assert.deepEqual(parseFloors('#0, #2-4，3、5～6',7),[0,2,3,4,5,6]);
  for (const s of ['','3-2','-1','0,','abc','1.2','0-9876543210']) assert.throws(()=>parseFloors(s,7));
});
test('manual keeps selected swipe, extra and swipe_info, one save even with overlapping ranges',async()=>{
  const {c,plan,env}=setup(), snapshot=structuredClone(c.chat);
  const p=plan('manual','#0,2-3,2');
  assert.equal(p.count,6);
  assert.deepEqual(c.chat,snapshot);
  assert.equal(c.saves,0);
  const result=await commit(p,env);
  assert.equal(result.floors,3); assert.equal(c.saves,1);
  assert.equal(c.chatMetadata.tainted,true);
  for(const i of [0,2,3]){
    const old=snapshot[i];
    assert.deepEqual(c.chat[i],{...old,swipes:[old.mes],swipe_id:0,swipe_info:[old.swipe_info[1]]});
  }
  for(const i of [1,4])assert.deepEqual(c.chat[i],snapshot[i]);
  await assert.rejects(commit(p,env));
});
test('AI-hidden scope excludes visual folds, system and tool rows and leaves visibility untouched',async()=>{
  const {c,plan,env}=setup();
  c.chat[2].folded=true;
  c.chat.push(msg(5,{name:'SillyTavern System'}),msg(7,{is_user:true}),msg(9,{role:'tool'}),
    msg(11,{extra:{isSmallSys:true}}),msg(13,{extra:{tool_invocations:[]}}),msg(15,{swipe_id:9}),
    msg(17,{mes:'edited'}),msg(19,{swipe_info:undefined}));
  const p=plan();
  assert.deepEqual(p.rows.map(r=>r.id),[1,3,12]);
  await commit(p,env);
  assert.equal(c.chat[1].is_system,true);
  assert.equal(c.chat[2].swipes.length,3);
  assert.equal(c.chat[12].swipes.length,1);
  assert.equal(c.chat[12].swipe_info,undefined);
});
test('new chat, changed slots, hidden state, editing, generation or revoked consent invalidate before writes',async()=>{
  for (const mutate of [
    ({c})=>c.chatId='elsewhere',({c})=>c.groupId='elsewhere',
    ({c})=>c.chat[3]=msg(3),({c})=>c.chat[3].swipe_id=0,({c})=>c.chat[3].is_system=false,
    ({c})=>c.chat[3].swipes[0]='new',({c})=>c.chat[3].swipe_info[1]={extra:{}},
    ({host})=>host.isGenerating=()=>true,({host})=>host.isChatSaving=true,({host})=>host.swipeState='editing',
    ({env})=>env.authorized=()=>false,({c})=>c.streamingProcessor={},
  ]){
    const f=setup(),p=f.plan();
    mutate(f);
    const before=structuredClone(f.c.chat);
    await assert.rejects(commit(p,f.env)); assert.equal(f.c.saves,0);
    assert.deepEqual(f.c.chat,before);
  }
});
test('native cold swipes hydrate only on confirmation, switch during hydration stops the whole batch',async()=>{
  for (const change of [false,true]){
    const {c,plan,env,host}=setup(),m=c.chat[3];
    m.tt_swipe_cold={record:3};m.swipes[0]=null;m.swipe_info[0]=null;
    let loaded=0;
    host.hydrateChatMessageSwipes=async id=>{
      assert.equal(id,3);loaded++;m.swipes[0]='cold';m.swipe_info[0]={};
      delete m.tt_swipe_cold;if(change)c.chatId='changed';return true;
    };
    const p=plan();assert.equal(loaded,0);
    if(change)await assert.rejects(commit(p,env));else await commit(p,env);
    assert.equal(loaded,1);assert.equal(c.chat[1].swipes.length,change?3:1);
    assert.equal(m.swipes.length,change?3:1);assert.equal(c.saves,change?0:1);
  }
});
test('host save rejection, false return and unconfirmed ST stored versions restore original arrays',async()=>{
  for (const which of ['error','false','mismatch']){
    const {c,host,plan,env}=setup(),snapshot=structuredClone(c.chat);
    const old=c.chat[1].swipes;
    if(which==='mismatch')host.getChatsFromFiles=async()=>({file:snapshot});
    else c.saveChat=async()=>{ if(which==='error')throw Error('offline');return false; };
    await assert.rejects(commit(plan(),env),/保存未确认/);
    assert.deepEqual(c.chat,snapshot);assert.deepEqual(c.chatMetadata,{});assert.equal(c.chat[1].swipes,old);
  }
});
test('ST group readback handles a chat header without shifting the displayed floor IDs',async()=>{
  for (const header of [[],[{chat_metadata:{tainted:true}}]]) {
    const {c,plan,env,host}=setup();
    c.groupId='123';
    host.getChatsFromFiles=async (files,group)=>{
      assert.equal(group,true);
      return {file:[...header,...structuredClone(c.chat)]};
    };
    await commit(plan('manual','#0,3'),env);
    assert.deepEqual(c.chat.map(m=>m.swipes.length),[1,3,3,1,3]);
  }
});
test('embedded list optimization is opt-in and avoids standalone owners',()=>{
  const store=new Map(), owner={stop(){assert.fail('standalone must not be stopped')}};
  const win={__freesiaScopedPanelLite1:owner};
  const engine=createRegexPanelLite({win,settingsStore:store});
  engine.boot();assert.equal(engine.enabled(),false);engine.setEnabled(true);
  assert.equal(engine.enabled(),false);assert.equal(win.__freesiaScopedPanelLite1,owner);
  engine.destroy();assert.equal(store.size,0);
});

test('keep selected Tavern Helper variables at slot zero for array and indexed map storage',async()=>{
  const {c,plan,env}=setup();
  const active={state:'current'};
  c.chat[1].variables=[{state:'first'},active,{state:'last'}];
  c.chat[3].variables={0:{},1:active,2:{},other:'preserved'};
  await commit(plan(),env);
  assert.deepEqual(c.chat[1].variables,[active]);
  assert.equal(c.chat[1].variables[0],active);
  assert.deepEqual(c.chat[3].variables,{0:active,other:'preserved'});
});
test('absent current variables never inherit a discarded state and failed saves restore variables',async()=>{
  const {c,plan,env}=setup();
  const old=[{wrong:true}];
  c.chat[1].variables=old;
  c.chat[3].variables={0:{wrong:true},2:{}};
  c.saveChat=async()=>false;
  await assert.rejects(commit(plan(),env));
  assert.equal(c.chat[1].variables,old);
  c.saveChat=async()=>{};
  await commit(plan(),env);
  assert.deepEqual(c.chat[1].variables,[{}]);
  assert.deepEqual(c.chat[3].variables,{});
});
