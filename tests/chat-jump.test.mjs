import test from "node:test";
import assert from "node:assert/strict";
import {createChatJump} from "../modules/chat-jump.js";

function fixture() {
  let end=99;
  const calls=[],pages=[];
  const original=async(...args)=>{calls.push(args);return 'ok';};
  const cmd={callback:original};
  const c={chatId:"one",chat:Array.from({length:100},()=>({})),SlashCommandParser:{commands:{"chat-jump":cmd}}};
  const row={getAttribute:()=>String(end),getBoundingClientRect:()=>({top:20})};
  const box={scrollTop:10,querySelector:()=>row,getBoundingClientRect:()=>({top:0})};
  const win={document:{getElementById:()=>box},setTimeout};
  const host={chat:c.chat,showMoreMessages:async n=>{pages.push(n);end-=n;}};
  const controls={win,context:()=>c,loadHost:async()=>host,external:()=>false,virtual:()=>false,paging:()=>true};
  const hook=createChatJump(controls);hook.bind();hook.bind();
  return {c,cmd,box,calls,pages,host,hook,controls};
}
test("native paging is bounded, yields and delegates original arguments exactly once",async()=>{
  const f=fixture();
  assert.equal(await f.cmd.callback({a:1},"10"),"ok");
  assert.deepEqual(f.pages,[32,32,25]);
  assert.deepEqual(f.calls,[[{a:1},"10"]]);
  assert.equal(f.box.scrollTop,30);
});
test("chat switches, no progress, second command and unload cancel obsolete work",async()=>{
  for(const action of ["switch","stuck","second","unload"]){
    const f=fixture();
    f.host.showMoreMessages=async n=>{
      f.pages.push(n);
      if(action==="switch")f.c.chatId="two";
      if(action==="second")await f.cmd.callback({},"97");
      if(action==="unload")f.hook.unbind();
    };
    assert.equal(await f.cmd.callback({},"10"),"");
    assert.deepEqual(f.pages,[32]);assert.equal(f.calls.length,action==="second"?1:0);
  }
});
test("external hosts, invalid input and disabled settings keep native behavior; later hooks survive",async()=>{
  const f=fixture();f.hook.unbind();
  for(const flags of [{external:()=>true},{paging:()=>false},{}]){
    const hook=createChatJump({...f.controls,...flags});hook.bind();
    assert.equal(await f.cmd.callback({},Object.keys(flags).length?"10":"oops"),"ok");
    assert.deepEqual(f.pages,[]);
    hook.unbind();
  }
  f.hook.bind();const other=async()=>{};f.cmd.callback=other;f.hook.unbind();
  assert.equal(f.cmd.callback,other);
});
