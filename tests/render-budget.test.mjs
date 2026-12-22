import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSize, smartPaging, deferPreset, createRenderBudget, sleepHistory } from '../modules/render-budget.js';

const tick = () => new Promise(r=>setImmediate(r));
const makeChat = mes => Array.from({length:50},()=>({mes}));

test('page budgets respect history, user limit, heavy markup and recent latency',()=>{
  for (const [mes,n] of [['ok',20],['x'.repeat(800),10],['<iframe>',5],['```html\n<div>',5],['x'.repeat(12000),2]]) {
    assert.equal(pageSize(makeChat(mes),40,100),n);
  }
  const chat=makeChat('hi');
  assert.equal(pageSize(chat,3,10),3);
  assert.equal(pageSize(chat,25,1),1);
  assert.equal(pageSize(chat,25,10,{count:10,ms:95}),5);
  assert.equal(pageSize(chat,25,0,{count:5,ms:250}),2);
  chat[14].mes='<svg>';
  assert.equal(pageSize(chat,25,100),10);
  assert.equal(pageSize(chat,25,"4"),4);
  assert.equal(pageSize(chat,15,100),5);
  assert.equal(pageSize([],0,20),0);
});

test('native loads once, avoids other owners and leaves chat and preferences intact',async()=>{
  const ctx={chat:makeChat('ok'),chatId:'a',powerUserSettings:{chat_truncation:30}};
  let first=40, managed=true, listener, time=0;
  const log=[], calls=[];
  const win={performance:{now:()=>time},document:{addEventListener:(name,f)=>listener=f,
    removeEventListener:(name,f)=>{assert.equal(f,listener);listener=null;}}};
  const button={parentElement:{id:'chat',querySelector:()=>({getAttribute:()=>String(first)})}};
  const event=()=>({target:{closest:()=>button},preventDefault(){this.defaultPrevented=true;},stopPropagation(){}});
  const stop=smartPaging({win,context:()=>ctx,blocked:()=>managed,changed:x=>log.push(x),
    host:{showMoreMessages:async n=>{calls.push(n);first-=n;time+=120;}}});
  const original=structuredClone(ctx);
  const click=event();listener(click);assert.equal(click.defaultPrevented,undefined);
  managed=false;listener(click);listener(event());
  assert.equal(click.defaultPrevented,true);assert.deepEqual(calls,[20]);
  await tick();listener(event());await tick();
  assert.deepEqual(calls,[20,10]);assert.equal(log.length,2);assert.deepEqual(ctx,original);
  stop();assert.equal(listener,null);
});

function preset() {
  let visible=false, resize;
  const events=[],win={ResizeObserver:class { constructor(f){resize=f;} observe(){} disconnect(){resize=null;} }};
  class Manager {
    serviceSettings={prompts:Array(150)};
    containerElement={id:'completion_prompt_manager',isConnected:true,getClientRects:()=>visible?[1]:[],closest:()=>null};
    async render() {
      events.push('tokens');
      await this.renderPromptManager();
      await this.renderPromptManagerListItems();
      this.makeDraggable();
    }
    async renderPromptManager(){events.push('header');}
    async renderPromptManagerListItems(){events.push(this.active);}
    makeDraggable(){events.push('drag');}
  }
  return {manager:new Manager(),win,events,open:()=>{visible=true;resize();}};
}

test('only the latest large ST preset UI is built, token work continues on every change',async()=>{
  const f=preset(), {manager,events}=f;
  const stop=deferPreset({...f,changed:()=>{}});
  manager.active='a';await manager.render();manager.active='b';await manager.render();
  assert.deepEqual(events,['tokens','tokens']);f.open();await tick();
  assert.deepEqual(events,['tokens','tokens','header','b','drag']);
  await manager.render();assert.deepEqual(events.slice(-4),['tokens','header','b','drag']);
  stop();assert.equal(Object.hasOwn(manager,'makeDraggable'),false);
});
test('smaller presets render immediately, pending work flushes on disable, external hooks are left alone',async()=>{
  const f=preset(), {manager,events}=f;
  const stop=deferPreset({...f,changed:()=>{}});
  manager.active=1;manager.serviceSettings.prompts.length=20;
  await manager.render();assert.deepEqual(events,['tokens','header',1,'drag']);
  manager.active=2;manager.serviceSettings.prompts.length=150;
  await manager.render();stop();await tick();
  assert.deepEqual(events.slice(-4),['tokens','header',2,'drag']);
  const third=manager.makeDraggable=()=>{};
  assert.equal(deferPreset({...f,changed:()=>{}}),null);
  assert.equal(manager.makeDraggable,third);
});

test('TT does not import the ST prompt manager or activate optimizations by default',()=>{
  let calls=0;
  const win={__TAURITAVERN__:{}}, settingsStore=new Map([['presetQueue',true]]);
  const engine=createRenderBudget({win,settingsStore,loadManager:()=>calls++,changed:()=>{}});
  engine.boot();assert.equal(calls,0);assert.deepEqual(engine.summary().names,[]);
  assert.doesNotMatch(engine.markup(),/data-budget="presetQueue"/);engine.destroy();
});

test('offscreen sleep resumes only infinite CSS animations paused by us, never the last reply',()=>{
  let io;
  const timeline={},animations=[];
  const row={isConnected:true,contains:()=>false,querySelector:()=>({getAnimations:()=>animations,contains:()=>true})};
  const last={...row,matches:()=>true};
  const chat={lastElementChild:last,querySelectorAll:()=>[row,last],addEventListener(){},removeEventListener(){}};
  const win={Element:class{getAnimations(){}},document:{timeline,getElementById:()=>chat},
    IntersectionObserver:class{constructor(f){io=f;}observe(){}disconnect(){}},
    MutationObserver:class{observe(){}disconnect(){}}};
  function anim(times,state,name){
    return {timeline,animationName:name,playState:state,effect:{getTiming:()=>({iterations:times})},
      pause(){this.playState='paused';},play(){this.playState='running';}};
  }
  animations.push(anim(Infinity,'running','spin'),anim(1,'running','expand'),anim(Infinity,'paused','other'),anim(Infinity,'running',''));
  const stop=sleepHistory({win});
  const observe=(target,isIntersecting)=>io([{target:Object.assign(target,{parentElement:chat}),isIntersecting}]);
  observe(last,false);assert.equal(animations[0].playState,'running');
  observe(row,false);assert.deepEqual(animations.map(a=>a.playState),['paused','running','paused','running']);
  observe(row,true);assert.equal(animations[0].playState,'running');
  observe(row,false);stop();observe(row,false);
  assert.equal(animations[0].playState,'running');assert.equal(animations[2].playState,'paused');
});
