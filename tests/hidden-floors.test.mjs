import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {hiddenHistory, createHiddenFloors} from '../modules/hidden-floors.js';

function fixture() {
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
      querySelector:s=>s.includes("mes_text") ? row.text : s.includes("ft-hidden-toggle") ? row.btn : null};
    row.text={before(btn){row.btn=btn;btn.closest=s=>s.includes("ft-hidden-toggle") ? btn : row;btn.remove=()=>{delete row.btn};}};
    return row;
  }
  rows.push(...data.chat.map((_, i)=>makeRow(i)));
  const chat={setAttribute(){},removeAttribute(){},scrollHeight:500,scrollTop:180,clientHeight:80,
    addEventListener:(e,fn)=>click=fn,removeEventListener:()=>click=null,
    contains:n=>rows.includes(n),
    querySelector:s=>rows.find(r=>r.getAttribute('mesid')===s.split('"')[1]),
    querySelectorAll:s=>rows.filter(r=>s.includes("is_system") ? r.matches(s) :
      s.includes("data-ft-hidden-floor") ? r.hasAttribute("data-ft-hidden-floor") &&
        (!s.includes("=") || s.includes(r.getAttribute("data-ft-hidden-floor"))) : true)};
  const win={document:{getElementById:()=>chat,createElement:()=>({setAttribute(k,v){this[k]=v}})},
    MutationObserver:class {constructor(cb){observer=cb} observe(){} disconnect(){observer=null}}};
  const settingsStore={get(){return this.value},set(_,v){this.value=v}};
  const ctl=createHiddenFloors({win,settingsStore,context:()=>data});
  return {ctl,data,rows,chat,makeRow,mutate:r=>observer([r]), click:row=>click({target:row.btn,preventDefault(){},stopPropagation(){}}),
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

test("off by default, reversible click, same message node and chat bytes, unhide and chat switch",()=>{
  const f=fixture(),r=f.rows[0],original=r.text;
  const before=JSON.stringify(f.data.chat);
  f.ctl.boot();f.clean();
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
