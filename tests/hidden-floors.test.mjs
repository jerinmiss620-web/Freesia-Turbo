import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {hiddenHistory, createHiddenFloors} from '../modules/hidden-floors.js';

function fixture(initial) {
  const data = {name2:"芒果",chat:[
    {name:"芒果", is_system:true, mes:"正文保持不变"},
    {name:"本人",is_user:true,is_system:true,mes:"用户留言"},
    {name:"SillyTavern System",is_system:true},
    {name:"芒果",is_system:true,extra:{tool_invocations:[]}},
    {name:"芒果",is_system:false},
    {name:"芒果",is_system:true}
  ], eventSource:new EventEmitter()};
  const rows = [];
  let observer, click;
  function makeRow(id) {
    const attrs=new Map([["mesid",String(id)],["is_system",String(data.chat[id].is_system)]]);
    const row={nodeType:1, getAttribute:k=>attrs.get(k), setAttribute:(k,v)=>attrs.set(k,v),
      hasAttribute:k=>attrs.has(k),removeAttribute:k=>attrs.delete(k),
      matches:s=>s.includes("is_system") ? attrs.get("is_system")==="true" || attrs.has("data-ft-hidden-floor") : true,
      closest:()=>row,
      querySelector:s=>s.includes("mes_text") ? row.text : s.includes("ft-hidden-toggle") ? row.btn : s.includes("ft-hidden-raw") ? row.rawBtn : null};
    row.text={before(btn){
      if(btn.className?.includes("ft-hidden-raw")){
        row.rawBtn=btn;btn.closest=s=>s.includes("ft-hidden-raw") ? btn : s===".mes[mesid]" ? row : null;btn.remove=()=>{delete row.rawBtn};
      } else {
        row.btn=btn;btn.closest=s=>s.includes("ft-hidden-toggle") ? btn : s===".mes[mesid]" ? row : null;btn.remove=()=>{delete row.btn};
      }
    }};
    return row;
  }
  rows.push(...data.chat.map((_, i)=>makeRow(i)));
  const chat={setAttribute(){},removeAttribute(){},scrollHeight:500,scrollTop:180,clientHeight:80,
    addEventListener:(e,fn)=>click=fn,removeEventListener:()=>click=null,
    contains:n=>rows.includes(n),
    querySelector:s=>rows.find(r=>r.getAttribute('mesid')===s.split('"')[1]),
    querySelectorAll:s=>rows.filter(r=>s.includes("is_system") ? r.matches(s) :
      s.includes("data-ft-hidden-floor") ? (r.hasAttribute("data-ft-hidden-floor") &&
        (!s.includes("=") || s.includes(r.getAttribute("data-ft-hidden-floor")))) ||
        (s.includes("data-ft-hidden-raw") && r.hasAttribute("data-ft-hidden-raw")) : true)};
  const win={document:{getElementById:()=>chat,createElement:()=>({getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v}})},
    MutationObserver:class {constructor(cb){observer=cb} observe(){} disconnect(){observer=null}}};
  const settingsStore={value:initial,get(){return this.value},set(_,v){this.value=v}};
  const ctl=createHiddenFloors({win,settingsStore,context:()=>data});
  return {ctl,data,rows,chat,makeRow,dispatch:e=>click(e),mutate:r=>observer([r]), click:row=>click({target:row.btn,preventDefault(){},stopPropagation(){}}),
    clean(){assert.ok(!click && !observer && !data.eventSource.eventNames().length)}};
}

test("only hidden history from the user or character is folded, never the active reply",()=>{
  const {data}=fixture();
  assert.deepEqual(data.chat.map((m,i)=>hiddenHistory(data,i)),[true,true,false,false,false,false]);
  data.streamingProcessor={messageId:0};
  assert.equal(hiddenHistory(data,0),false);
  data.chat[1]={name:"群聊成员",is_system:true,original_avatar:"one.png"};
  data.groupId="group";
  assert.equal(hiddenHistory(data,1),true);
  data.chat[1].extra={type:"narrator"};
  assert.equal(hiddenHistory(data,1),false);
});

test("defaults to auto at 100 floors, explicit off stays detached, reversible click and unhide work",()=>{
  const f=fixture(),r=f.rows[0],original=r.text;
  const before=JSON.stringify(f.data.chat);
  f.ctl.boot();
  assert.deepEqual(f.ctl.preferences(),{mode:"auto",threshold:100});
  assert.equal(f.ctl.currentMode(),"off");
  assert.ok(!f.rows.some(x=>x.btn));
  f.ctl.configure("off");f.clean();
  const fLegacyOff=fixture(false);
  fLegacyOff.ctl.boot();fLegacyOff.clean();
  assert.deepEqual(fLegacyOff.ctl.preferences(),{mode:"off",threshold:100});
  f.ctl.setEnabled(true);
  assert.deepEqual(f.ctl.snapshot(),{enabled:true,mounted:6,folded:2,opened:0});
  assert.equal(r.btn.textContent,"（已折叠，点击查看）");
  f.click(r);assert.equal(r.btn['aria-expanded'],'true');
  f.click(r);assert.equal(r.btn['aria-expanded'],'false');
  f.click(r);f.data.eventSource.emit('chat_id_changed');
  assert.equal(r.btn['aria-expanded'],'false');
  assert.equal(r.text,original);
  assert.equal(JSON.stringify(f.data.chat),before);
  f.data.chat[0].is_system=false;r.setAttribute('is_system','false');
  f.mutate({type:'attributes',target:r});
  assert.ok(!r.btn);
  f.ctl.setEnabled(false);f.clean();assert.ok(!f.rows.some(x=>x.btn));
});

test("virtual remount, a newly historical row and recycled IDs are reconciled without losing the original body",()=>{
  const f=fixture(); f.ctl.setEnabled(true);
  const r=f.rows.shift(); f.click(r);
  f.mutate({type:'childList',target:f.chat,removedNodes:[r],addedNodes:[]});
  assert.ok(!r.btn);
  const fresh=f.makeRow(0);f.rows.unshift(fresh);
  f.data.chat.push({name:"芒果",is_system:false});const last=f.makeRow(6);f.rows.push(last);
  f.mutate({type:'childList',target:f.chat,removedNodes:[],addedNodes:[fresh,last]});
  assert.equal(fresh.btn['aria-expanded'],'true');
  assert.equal(f.rows[5].btn['aria-expanded'],'false');
  fresh.setAttribute("mesid","2");
  f.mutate({type:'attributes',target:fresh});
  assert.ok(!fresh.btn);
  f.ctl.destroy();f.clean();
});

test("old opt-in stays fold-only, auto uses total chat length and restores when below threshold",()=>{
  const f=fixture(true);
  f.ctl.boot();
  assert.deepEqual(f.ctl.preferences(),{mode:"fold",threshold:100});
  f.ctl.configure("auto",7);
  assert.equal(f.ctl.currentMode(),"off");
  assert.ok(!f.rows.some(r=>r.btn));
  f.data.chat.push({name:"芒果",is_system:false});
  const next=f.makeRow(6);
  f.rows.push(next);
  f.mutate({type:"childList",target:f.chat,removedNodes:[],addedNodes:[next]});
  assert.equal(f.ctl.currentMode(),"light");
  assert.deepEqual(f.ctl.snapshot(),{enabled:true,mounted:7,folded:3,opened:0});
  assert.equal(f.rows[5].btn.getAttribute('aria-label'),"展开");
  f.data.chat.pop();
  f.rows.pop();
  f.mutate({type:"childList",target:f.chat,removedNodes:[next],addedNodes:[]});
  assert.ok(!f.rows.some(r=>r.btn));
  f.ctl.configure("off");
  f.ctl.boot();f.clean();
});

test("virtual chat with few mounted rows, jump, re-mount and stream exclusion",()=>{
  const f=fixture({mode:"auto",threshold:100});
  f.data.eventTypes={MESSAGE_SENT:"sent",GENERATION_STARTED:"start",GENERATION_ENDED:"end"};
  f.ctl.boot();
  f.data.chat.length=1500;
  f.data.eventSource.emit("sent");
  assert.equal(f.ctl.snapshot().mounted,6);
  assert.equal(f.ctl.currentMode(),"light");
  const row=f.rows[0], btn=row.btn;
  f.click(row);
  assert.equal(btn.getAttribute('aria-label'),"收起");
  f.rows.shift();
  f.mutate({type:"childList",target:f.chat,addedNodes:[],removedNodes:[row]});
  f.rows.unshift(row);
  f.mutate({type:"childList",target:f.chat,addedNodes:[row],removedNodes:[]});
  assert.equal(row.btn,btn);
  assert.equal(btn.getAttribute("aria-expanded"),"true");
  f.data.streamingProcessor={messageId:0};
  f.data.eventSource.emit("start");
  assert.ok(!row.btn);
  delete f.data.streamingProcessor;
  f.data.eventSource.emit("end");
  assert.equal(row.btn,btn);
  f.ctl.destroy();f.clean();
});

test("always-light, malformed threshold recovery and returning from native edit",()=>{
  const f=fixture();
  f.ctl.configure("light",0);
  assert.deepEqual(f.ctl.preferences(),{mode:"light",threshold:100});
  const row=f.rows[1], orig=row.querySelector;
  row.querySelector=s=>s.includes("edit_textarea")?{}:orig(s);
  f.mutate({type:"attributes",target:row});
  assert.ok(!row.btn);
  row.querySelector=orig;
  f.mutate({type:"attributes",target:row});
  assert.equal(row.btn.getAttribute('aria-label'),"展开");
  f.ctl.configure("fold");
  assert.equal(row.btn.textContent,"（已折叠，点击查看）");
  f.ctl.destroy();f.clean();
});

test("1800 messages: after hiding 0..1700 offscreen, remount uses chat data and recognizes renamed speakers",()=>{
  const f=fixture({mode:"auto",threshold:100});
  f.data.chat=Array.from({length:1800},(_,id)=>({
    name:id%2?"本人":"旧角色名",mes:String(id),is_user:!!(id%2),is_system:false
  }));
  f.rows.splice(0,f.rows.length,...[10,11,1700,1701,1799].map(f.makeRow));
  f.ctl.boot();
  const group=f.rows.splice(0,3);
  f.mutate({type:"childList",target:f.chat,removedNodes:group,addedNodes:[]});
  for(let i=0;i<=1700;i++)f.data.chat[i].is_system=true;
  const before=JSON.stringify(f.data.chat);
  f.rows.unshift(...group);
  f.mutate({type:"childList",target:f.chat,removedNodes:[],addedNodes:group});
  assert.deepEqual(f.rows.map(r=>!!r.btn),[true,true,true,false,false]);
  const target=group[0];
  assert.equal(target.getAttribute("is_system"),"false");
  assert.match(target.btn.className,/fa-solid fa-chevron-down/);
  assert.equal(target.btn.textContent,"");
  assert.equal(target.btn.getAttribute("aria-label"),"展开");
  f.click(target);
  assert.match(target.btn.className,/fa-chevron-up/);
  assert.equal(target.btn.getAttribute("aria-expanded"),"true");
  assert.equal(target.btn.getAttribute("aria-label"),"收起");
  assert.equal(target.btn.textContent,"");
  assert.equal(JSON.stringify(f.data.chat),before);
  f.ctl.configure("fold");
  assert.equal(target.btn.className,"ft-hidden-toggle");
  assert.equal(target.btn.textContent,"（收起此楼）");
  f.data.chat[10].is_system=false;
  target.setAttribute("is_system","true");
  f.mutate({type:"attributes",target});
  assert.ok(!target.btn);
  f.ctl.destroy();f.clean();
});

test("an old speaker name never overrides system, tool or narrator exclusions",()=>{
  const f=fixture();
  for (const extra of [{name:"System"},{role:"system"},{role:"tool"},{extra:{type:"narrator"}},
      {extra:{tool_invocations:[]}},{extra:{uses_system_ui:true}},{extra:{isSmallSys:true}}]) {
    f.data.chat[0]={name:"旧名",is_system:true,is_user:false,mes:"content",...extra};
    assert.equal(hiddenHistory(f.data,0),false);
  }
});

test("light disclosure keeps author and body independent and passes the original toolbar clicks through",()=>{
  const f=fixture({mode:"light",threshold:100});
  f.ctl.boot();
  const row=f.rows[0], original=row.text;
  function tap(kind) {
    let stopped=false;
    const target={closest:s=>s===".mes[mesid]" ? row :
      kind==="name" && s===".name_text" ? target :
      kind==="action" && s.includes(".mes_buttons") ? target : null};
    f.dispatch({target,preventDefault(){assert.fail("unexpected preventDefault")},stopPropagation(){stopped=true}});
    return stopped;
  }
  f.click(row);
  assert.equal(row.getAttribute("data-ft-hidden-floor"),"open");
  assert.equal(row.hasAttribute("data-ft-full-name"),false);
  assert.equal(tap("action"),false);
  assert.equal(tap("body"),false);
  assert.equal(tap("name"),true);
  assert.equal(row.hasAttribute("data-ft-full-name"),true);
  assert.equal(row.btn["aria-expanded"],"true");
  tap("name");
  assert.equal(row.hasAttribute("data-ft-full-name"),false);
  f.click(row);
  assert.equal(row.btn["aria-expanded"],"false");
  assert.equal(row.text,original);
  f.ctl.destroy();f.clean();
});

test("light open row can temporarily restore native rendering and switch back to lightweight",()=>{
  const f=fixture({mode:"light",threshold:100});
  f.ctl.boot();
  const row=f.rows[0], original=row.text;
  assert.ok(!row.rawBtn);
  f.click(row);
  assert.equal(row.getAttribute("data-ft-hidden-floor"),"open");
  assert.equal(row.rawBtn.textContent,"查看原楼层效果");
  assert.equal(row.rawBtn.getAttribute("data-ft-raw"),"off");
  f.dispatch({target:row.rawBtn,preventDefault(){},stopPropagation(){}});
  assert.equal(row.hasAttribute("data-ft-hidden-floor"),false);
  assert.equal(row.hasAttribute("data-ft-hidden-raw"),true);
  assert.ok(!row.btn);
  assert.equal(row.rawBtn.textContent,"恢复轻量化");
  assert.equal(row.rawBtn.getAttribute("data-ft-raw"),"on");
  assert.equal(row.text,original);
  f.dispatch({target:row.rawBtn,preventDefault(){},stopPropagation(){}});
  assert.equal(row.hasAttribute("data-ft-hidden-raw"),false);
  assert.equal(row.getAttribute("data-ft-hidden-floor"),"folded");
  assert.equal(row.btn["aria-expanded"],"false");
  assert.ok(!row.rawBtn);
  f.click(row);
  f.dispatch({target:row.rawBtn,preventDefault(){},stopPropagation(){}});
  f.data.eventSource.emit("chat_id_changed");
  assert.equal(row.hasAttribute("data-ft-hidden-raw"),false);
  assert.equal(row.getAttribute("data-ft-hidden-floor"),"folded");
  assert.ok(!row.rawBtn);
  f.click(row);
  f.dispatch({target:row.rawBtn,preventDefault(){},stopPropagation(){}});
  f.ctl.configure("off");
  assert.equal(row.hasAttribute("data-ft-hidden-raw"),false);
  assert.ok(!row.rawBtn);
  f.ctl.destroy();f.clean();
});
